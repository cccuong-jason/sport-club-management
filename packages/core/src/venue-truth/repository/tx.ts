import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/**
 * Who writes venue data. Not a club member: the crawler/ingest service or an operator
 * (verification queue). The id is recorded on tasks and in `app.actor` for auditing.
 */
export type VenueActor = { kind: 'service' | 'operator'; id: string }

/** Public reads, as scm_app with no club or user selected. Sees public venue tables only. */
export async function withVenueReader<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}

/** Venue writes, as scm_venue_writer. Callers (API, jobs) authenticate the actor first. */
export async function withVenueWriter<T>(
  db: Database,
  actor: VenueActor,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_venue_writer`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.actor', ${`${actor.kind}:${actor.id}`}, true)`,
    )
    return fn(tx)
  })
}

/** Rows of a raw execute() on either driver (postgres-js returns an array, PGlite { rows }). */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  return ((result as { rows?: T[] }).rows ?? []) as T[]
}

export const iso = (d: Date | string | null | undefined): string | null =>
  d === null || d === undefined ? null : new Date(d).toISOString()
