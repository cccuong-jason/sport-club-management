import { asc, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { opsServiceEnv } from '../../db/ops-portal-schema'
import { withOpsPortal } from './tx'

/*
 * Secrets in the portal (ADR 0044): each service reports at start whether each secret it reads
 * is set. Only names and booleans are stored; a value never leaves its process.
 */

export type EnvService = 'web' | 'api' | 'worker'

/** Secrets (and secret-bearing settings) per service. Names only. */
export const SERVICE_SECRETS: Record<EnvService, readonly string[]> = {
  web: [
    'DATABASE_URL',
    'CLERK_SECRET_KEY',
    'VOTE_ENC_KEY',
    'SENTRY_DSN',
    'CRAWL_S3_SECRET_ACCESS_KEY',
  ],
  api: [
    'DATABASE_URL',
    'CLERK_SECRET_KEY',
    'INTERNAL_SERVICE_TOKEN',
    'INTERNAL_OPERATOR_TOKENS',
    'VENUE_CLAIM_CODE_SECRET',
    'VAPID_PRIVATE_KEY',
    'FCM_SERVICE_ACCOUNT_JSON',
    'ESMS_API_KEY',
    'ESMS_SECRET_KEY',
    'SMS_WEBHOOK_TOKEN',
    'ZALO_ZNS_ACCESS_TOKEN',
    'CRAWL_S3_SECRET_ACCESS_KEY',
  ],
  worker: [
    'DATABASE_URL',
    'INTERNAL_SERVICE_TOKEN',
    'ANTHROPIC_API_KEY',
    'GOOGLE_PLACES_API_KEY',
    'CRAWL_S3_SECRET_ACCESS_KEY',
    'CRAWL_R2_SECRET_ACCESS_KEY',
    'VAPID_PRIVATE_KEY',
    'FCM_SERVICE_ACCOUNT_JSON',
    'POSTMARK_SERVER_TOKEN',
    'ESMS_API_KEY',
    'ESMS_SECRET_KEY',
    'ZALO_ZNS_ACCESS_TOKEN',
  ],
}

/** Records which of the service's secrets are set (non-empty). Never reads out a value. */
export async function reportServiceEnv(
  db: Database,
  service: EnvService,
  env: Record<string, string | undefined>,
  names: readonly string[] = SERVICE_SECRETS[service],
): Promise<void> {
  const rows = [...new Set(names)].map((name) => ({
    service,
    name,
    isSet: Boolean(env[name]?.trim()),
  }))
  if (rows.length === 0) return
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx
      .insert(opsServiceEnv)
      .values(rows)
      .onConflictDoUpdate({
        target: [opsServiceEnv.service, opsServiceEnv.name],
        set: { isSet: sql`excluded.is_set`, reportedAt: sql`now()` },
      })
  })
}

export type ServiceEnvView = {
  service: EnvService
  name: string
  isSet: boolean
  reportedAt: string
}

export async function listServiceEnv(db: Database): Promise<ServiceEnvView[]> {
  const rows = await withOpsPortal(db, (tx) =>
    tx.select().from(opsServiceEnv).orderBy(asc(opsServiceEnv.service), asc(opsServiceEnv.name)),
  )
  return rows.map((r) => ({
    service: r.service as EnvService,
    name: r.name,
    isSet: r.isSet,
    reportedAt: r.reportedAt.toISOString(),
  }))
}
