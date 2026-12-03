import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import type { VenueActor } from '../../venue-truth/repository/tx'

/**
 * Who acts on verification data: the service (worker, provider webhooks), an operator,
 * or a signed-in user (claims, reports). Users act only on their own claims and reports;
 * repositories filter by `id` for them.
 */
export type VerificationActor = VenueActor | { kind: 'user'; id: string }
export type UserActor = Extract<VerificationActor, { kind: 'user' }>

export const actorLabel = (a: VerificationActor) => `${a.kind}:${a.id}`

/** Runs as scm_venue_writer with the actor in `app.actor`, like withVenueWriter. */
export async function withVerificationWriter<T>(
  db: Database,
  actor: VerificationActor,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_venue_writer`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', ${actor.kind === 'user' ? actor.id : ''}, true), set_config('app.actor', ${actorLabel(actor)}, true)`,
    )
    return fn(tx)
  })
}

/** Serializes work on one key inside the transaction (released at commit). */
export async function lockKey(tx: Tx, key: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
}
