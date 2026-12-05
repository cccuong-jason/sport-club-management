import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { Database } from './client'
import type { SqlRunner } from './portability/bootstrap'
import { classifyDatabaseUrl, driverOptions, type ConnectionInfo } from './portability/connection'
import { postgresRunner } from './portability/runners'
import * as schema from './schema'

export type CreateDatabaseOptions = {
  max?: number
  /** DATABASE_POOL_MODE override (direct | session | transaction); default from the env. */
  poolMode?: string | null
}

/**
 * Connects to Postgres. The login role must be allowed to SET ROLE scm_app
 * (the owner role or a role granted scm_app); RLS then applies per transaction.
 * Behind a transaction pooler (Supabase port 6543) prepared statements are off (ADR 0034).
 */
export function createDatabase(url: string, opts: CreateDatabaseOptions = {}): Database {
  return connectPostgres(url, opts).db
}

/** Like createDatabase, and also says how the URL was classified (for startup logs and checks). */
export function connectPostgres(
  url: string,
  opts: CreateDatabaseOptions = {},
): { db: Database; info: ConnectionInfo; end: () => Promise<void> } {
  const info = classifyDatabaseUrl(url, opts.poolMode ?? process.env.DATABASE_POOL_MODE)
  const client = postgres(url, {
    max: opts.max ?? 10,
    onnotice: () => {},
    ...driverOptions(info),
  })
  return {
    db: drizzle(client, { schema }) as unknown as Database,
    info,
    end: () => client.end(),
  }
}

/**
 * One dedicated connection as a SqlRunner (startup probes and tools): every statement runs on
 * the same client connection, so session behaviour can be observed.
 */
export function openSingleConnection(url: string): { run: SqlRunner; end: () => Promise<void> } {
  const client = postgres(url, { max: 1, onnotice: () => {} })
  return { run: postgresRunner(client), end: () => client.end() }
}
