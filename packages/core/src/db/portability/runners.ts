import { sql } from 'drizzle-orm'
import type { Database } from '../client'
import type { SqlRunner } from './bootstrap'

/** Rows of a raw result from postgres.js (an array) or PGlite (`{ rows }`). */
export function resultRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[]
  return ((result as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[]
}

/** A SqlRunner over a drizzle Database (any driver). Each call may use another pool connection. */
export function databaseRunner(db: Database): SqlRunner {
  return async (text) => resultRows(await db.execute(sql.raw(text)))
}

/** A SqlRunner over postgres.js `unsafe` (one statement or a simple multi-statement text). */
export function postgresRunner(client: {
  unsafe: (text: string) => PromiseLike<unknown>
}): SqlRunner {
  return async (text) => resultRows(await client.unsafe(text))
}

/** A SqlRunner over a PGlite-like client (`query` returns `{ rows }`). */
export function pgliteRunner(client: {
  query: (text: string) => Promise<{ rows: unknown[] }>
}): SqlRunner {
  return async (text) => (await client.query(text)).rows as Record<string, unknown>[]
}
