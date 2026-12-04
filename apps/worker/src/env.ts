import { z } from 'zod'
import { channelsFromEnv } from '@scm/core'
import { DEFAULT_LIMITS } from '@scm/crawler'

/*
 * Worker configuration from the environment. Keys are optional: without them
 * the matching source or extractor is disabled with a code, never faked.
 * describeConfig() reports what is configured as booleans; secret values are
 * never printed or logged.
 */

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'))

const positiveInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return fallback
      const n = Number(v)
      if (!Number.isInteger(n) || n <= 0) {
        ctx.addIssue({ code: 'custom', message: 'expected a positive integer' })
        return z.NEVER
      }
      return n
    })

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))

const optionalUrl = z
  .union([z.literal(''), z.url({ protocol: /^https?$/ })])
  .optional()
  .transform((v) => (v ? v : undefined))

export const WorkerEnv = z.object({
  DATABASE_URL: z.string().regex(/^(postgres(ql)?|pglite):\/\//, 'postgres:// or pglite://'),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: optionalString,
  GOOGLE_PLACES_API_KEY: optionalString,
  INGEST_URL: optionalUrl,
  INTERNAL_SERVICE_TOKEN: optionalString,
  OVERPASS_URL: optionalUrl,
  CRAWLER_CONTACT_URL: optionalUrl,
  CRAWLER_RESPECT_ROBOTS: flag(true),
  CRAWL_MAX_PAGES_PER_RUN: positiveInt(DEFAULT_LIMITS.maxPagesPerRun),
  CRAWL_MAX_LLM_TOKENS_PER_RUN: positiveInt(DEFAULT_LIMITS.maxLlmTokensPerRun),
  CRAWL_RUN_DEADLINE_MINUTES: positiveInt(DEFAULT_LIMITS.runDeadlineMinutes),
  CRAWL_SCHEDULES: flag(true),
  CRAWL_STORAGE_DIR: optionalString,
  CRAWL_R2_ENDPOINT: optionalUrl,
  CRAWL_R2_BUCKET: optionalString,
  CRAWL_R2_ACCESS_KEY_ID: optionalString,
  CRAWL_R2_SECRET_ACCESS_KEY: optionalString,
  /** The match deadline sweeper (ADR 0026): on by default. */
  MATCH_SWEEPER: flag(true),
  /** Cron of the sweeper's scan (Asia/Ho_Chi_Minh), five fields. */
  MATCH_SWEEP_CRON: z
    .string()
    .optional()
    .transform((v) => (v ? v.trim() : '* * * * *'))
    .refine((v) => v.split(/\s+/).length === 5, 'expected a five-field cron'),
  // Remote venue verification (ADR 0028): the tick runs always; inquiries need ZNS.
  VERIFICATION_SCHEDULE: flag(true),
  ZALO_ZNS_ACCESS_TOKEN: optionalString,
  ZALO_ZNS_TEMPLATES: optionalString,
  // Notifications (ADR 0029). A channel without its keys fails its deliveries
  // with channel_not_configured; in-app notifications need nothing.
  NOTIFICATIONS: flag(true),
  NOTIFY_TICK_SECONDS: positiveInt(5),
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  // SMS (ADR 0030): critical notifications only, with daily cost guards. Zalo is not a
  // player channel; ZALO_ZNS_* above are for venue inquiries only.
  SMS_PROVIDER: z.enum(['esms', 'none', '']).optional(),
  ESMS_API_KEY: optionalString,
  ESMS_SECRET_KEY: optionalString,
  ESMS_BRANDNAME: optionalString,
  ESMS_SANDBOX: flag(false).transform((v) => (v ? 'true' : 'false')),
  SMS_CALLBACK_BASE_URL: optionalUrl,
  SMS_WEBHOOK_TOKEN: optionalString,
  SMS_PER_USER_PER_DAY: z.string().regex(/^\d*$/, 'expected a whole number').optional(),
  SMS_DAILY_BUDGET: z.string().regex(/^\d*$/, 'expected a whole number').optional(),
  POSTMARK_SERVER_TOKEN: optionalString,
  NOTIFY_EMAIL_FROM: optionalString,
  POSTMARK_MESSAGE_STREAM: optionalString,
})
export type WorkerEnv = z.infer<typeof WorkerEnv>

/** Parses the environment. Errors name the variable, never its value. */
export function loadEnv(env: NodeJS.ProcessEnv): WorkerEnv {
  const r = WorkerEnv.safeParse(env)
  if (!r.success) {
    const names = [...new Set(r.error.issues.map((i) => String(i.path[0])))].sort()
    throw new Error(`Invalid worker configuration: ${names.join(', ')}`)
  }
  return r.data
}

/** What is configured, safe to print. */
export function describeConfig(e: WorkerEnv) {
  return {
    database: e.DATABASE_URL.startsWith('pglite://') ? 'pglite' : 'postgres',
    googlePlaces: Boolean(e.GOOGLE_PLACES_API_KEY),
    llmExtractor: Boolean(e.ANTHROPIC_API_KEY),
    ingest: Boolean(e.INGEST_URL),
    ingestToken: Boolean(e.INTERNAL_SERVICE_TOKEN),
    respectRobots: e.CRAWLER_RESPECT_ROBOTS,
    snapshots: e.CRAWL_R2_BUCKET ? 'r2' : 'disk',
    matchSweeper: e.MATCH_SWEEPER,
    venueMessenger: Boolean(e.ZALO_ZNS_ACCESS_TOKEN),
    limits: {
      maxPagesPerRun: e.CRAWL_MAX_PAGES_PER_RUN,
      maxLlmTokensPerRun: e.CRAWL_MAX_LLM_TOKENS_PER_RUN,
      runDeadlineMinutes: e.CRAWL_RUN_DEADLINE_MINUTES,
    },
    notifications: e.NOTIFICATIONS ? channelsFromEnv(e).describe : false,
  }
}
