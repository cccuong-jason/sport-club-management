import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/**
 * The stats role (ADR 0039): projections, skill updates, export and erasure. It reads
 * confirmed match facts across clubs, so only code that filters by the player it works for,
 * that writes projections, or that only counts (ADR 0085), may run here; never a request a club
 * or user context can serve.
 */
export function withPlayerStats<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_player_stats`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.card_slug', '', true)`,
    )
    return fn(tx)
  })
}

/**
 * A public card reader: no club, no user, only the card whose slug is presented (and only
 * its public rows, RLS).
 */
export function withCardSlug<T>(
  db: Database,
  slug: string,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.card_slug', ${slug}, true)`,
    )
    return fn(tx)
  })
}

/** Queue subject of the "re-aggregate peer ratings" item (one row, whatever changed). */
export const RATINGS_SUBJECT = '00000000-0000-0000-0000-000000000000'
