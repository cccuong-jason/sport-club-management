import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/**
 * The notification worker's transaction: role scm_notifier, no club and no
 * user selected. It may read the outbox and write notifications for any club
 * (drizzle/0012_notifications_rls.sql); nothing else in the app uses it.
 */
export async function withNotifier<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_notifier`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}

/** Rows of a raw execute() on either driver (postgres-js returns an array, PGlite { rows }). */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  return ((result as { rows?: T[] }).rows ?? []) as T[]
}
