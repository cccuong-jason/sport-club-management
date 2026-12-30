import { and, eq, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { users } from '../../db/schema'
import { venueClaims } from '../../db/venue-verification-schema'
import { venues } from '../../db/venue-schema'
import { assertId, notFound } from '../../repositories/guards'
import { forgetPayer } from '../../repositories/forget-payer'
import type { VenueTruthConfig } from '../../venue-truth/domain'
import { recompute } from './shared'
import { actorLabel, type VerificationActor } from './tx'

/*
 * Deleting a user deletes their venue claims (ON DELETE CASCADE). A venue whose only
 * verified claim was theirs must stop showing `owner_claimed`, and its truth (the owner's
 * observations weigh more) is recomputed. Postgres cannot do this in a trigger: venues
 * are FORCE RLS and writable by scm_venue_writer only. So:
 *
 * - deleteUserAccount deletes the user and repairs their venues in one transaction;
 * - resyncOwnerClaimed (venue-truth) is the set-based safety net the daily truth job runs first, for
 *   deletions made any other way (SQL console, a cascade from elsewhere).
 */

async function asVenueWriter(tx: Tx, actor: VerificationActor) {
  await tx.execute(sql`set local role scm_venue_writer`)
  await tx.execute(
    sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.actor', ${actorLabel(actor)}, true)`,
  )
}

/** Sets each venue's owner_claimed from its verified claims and recomputes its truth. */
async function syncVenues(
  tx: Tx,
  venueIds: readonly string[],
  now: Date,
  truthConfig?: VenueTruthConfig,
) {
  for (const venueId of venueIds) {
    const [claim] = await tx
      .select({ id: venueClaims.id })
      .from(venueClaims)
      .where(and(eq(venueClaims.venueId, venueId), eq(venueClaims.status, 'verified')))
      .limit(1)
    await tx
      .update(venues)
      .set({ ownerClaimed: claim !== undefined })
      .where(eq(venues.id, venueId))
    await recompute(tx, venueId, now, [], truthConfig)
  }
}

/**
 * Deletes a user account (privileged: runs as the service login, which owns the tables;
 * no application role may delete users). Their verified claims go with them, and every
 * venue they had claimed gets `owner_claimed` and its truth recomputed in the same
 * transaction. What they paid to clubs stays there without them (`forgetPayer`). Returns
 * the venues that were repaired. A foreign key that refuses the
 * deletion rolls everything back.
 */
export async function deleteUserAccount(
  db: Database,
  actor: VerificationActor,
  userId: string,
  opts: { now?: Date; truthConfig?: VenueTruthConfig } = {},
): Promise<{ venueIds: string[] }> {
  const id = assertId(userId, 'User')
  return db.transaction((tx) => deleteUserInTx(tx, actor, id, opts))
}

/** `deleteUserAccount` inside a transaction that has more to do (`account/repository.ts`). */
export async function deleteUserInTx(
  tx: Tx,
  actor: VerificationActor,
  id: string,
  opts: { now?: Date; truthConfig?: VenueTruthConfig } = {},
): Promise<{ venueIds: string[] }> {
  await asVenueWriter(tx, actor)
  const claimed = await tx
    .selectDistinct({ venueId: venueClaims.venueId })
    .from(venueClaims)
    .where(and(eq(venueClaims.userId, id), eq(venueClaims.status, 'verified')))
  await tx.execute(sql`reset role`)
  await forgetPayer(tx, id)
  const deleted = await tx.delete(users).where(eq(users.id, id)).returning({ id: users.id })
  if (deleted.length === 0) throw notFound('User')
  await asVenueWriter(tx, actor)
  const venueIds = claimed.map((c) => c.venueId).sort()
  await syncVenues(tx, venueIds, opts.now ?? new Date(), opts.truthConfig)
  return { venueIds }
}
