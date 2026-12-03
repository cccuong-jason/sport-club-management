import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/**
 * Anonymous discovery reads: scm_app with no club and no user. Sees the public read
 * models, venues, open public match posts, public reputations, discoverable profiles.
 */
export async function withDiscoveryReader<T>(
  db: Database,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.share_token', '', true)`,
    )
    return fn(tx)
  })
}

/** A geography point from validated coordinates. */
export const geoPoint = (p: { lat: number; lng: number }) =>
  sql`ST_SetSRID(ST_MakePoint(${p.lng}::float8, ${p.lat}::float8), 4326)::geography`

/** JS number from a numeric column on either driver (strings for bigint/numeric). */
export const toNum = (v: unknown): number => (typeof v === 'number' ? v : Number(v))

export const toDate = (v: unknown): Date | null =>
  v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v))
