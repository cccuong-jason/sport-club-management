import 'server-only'
import { createDatabase, type Database } from '@scm/core'

const globalForDb = globalThis as unknown as { __scmDb?: Promise<Database> }

/**
 * One database handle per server process (kept across dev hot reloads).
 * DATABASE_URL=postgres://… in normal use; pglite:///dir for e2e and demos.
 */
export function getDb(): Promise<Database> {
  if (!globalForDb.__scmDb) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')
    globalForDb.__scmDb = url.startsWith('pglite:')
      ? import('@scm/core/pglite').then((m) => m.createPgliteDatabase(url))
      : Promise.resolve(createDatabase(url))
  }
  return globalForDb.__scmDb
}
