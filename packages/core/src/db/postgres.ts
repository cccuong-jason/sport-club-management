import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { Database } from './client'
import * as schema from './schema'

/**
 * Connects to Postgres. The login role must be allowed to SET ROLE scm_app
 * (the owner role or a role granted scm_app); RLS then applies per transaction.
 */
export function createDatabase(url: string, opts: { max?: number } = {}): Database {
  const client = postgres(url, { max: opts.max ?? 10, onnotice: () => {} })
  return drizzle(client, { schema }) as unknown as Database
}
