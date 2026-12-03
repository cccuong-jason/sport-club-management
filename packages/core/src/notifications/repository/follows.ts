import { and, asc, eq } from 'drizzle-orm'
import { withClub, type Database } from '../../db/client'
import { venueFollows } from '../../db/notification-schema'
import { venues } from '../../db/venue-schema'
import type { ClubContext } from '../../domain/context'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { NotificationError } from '../errors'

export type VenueFollowDto = { venueId: string; createdAt: string }

/** Venues the club follows; their status changes are notified to its members. */
export async function listVenueFollows(db: Database, ctx: ClubContext): Promise<VenueFollowDto[]> {
  return withClub(db, ctx, async (tx) => {
    const rows = await tx
      .select({ venueId: venueFollows.venueId, createdAt: venueFollows.createdAt })
      .from(venueFollows)
      .where(eq(venueFollows.clubId, ctx.clubId))
      .orderBy(asc(venueFollows.createdAt), asc(venueFollows.venueId))
    return rows.map((r) => ({ venueId: r.venueId, createdAt: r.createdAt.toISOString() }))
  })
}

/** Follows a venue (admin). Following twice is a no-op that returns the first follow. */
export async function followVenue(
  db: Database,
  ctx: ClubContext,
  venueId: string,
): Promise<VenueFollowDto> {
  requireAdmin(ctx)
  const id = assertId(venueId, 'Venue')
  return withClub(db, ctx, async (tx) => {
    const [venue] = await tx.select({ id: venues.id }).from(venues).where(eq(venues.id, id))
    if (!venue) throw notFound('Venue')
    await tx
      .insert(venueFollows)
      .values({ clubId: ctx.clubId, venueId: id, createdBy: ctx.userId })
      .onConflictDoNothing()
    const [row] = await tx
      .select({ venueId: venueFollows.venueId, createdAt: venueFollows.createdAt })
      .from(venueFollows)
      .where(and(eq(venueFollows.clubId, ctx.clubId), eq(venueFollows.venueId, id)))
    return { venueId: row!.venueId, createdAt: row!.createdAt.toISOString() }
  })
}

/** Stops following (admin); `not_following` when the club did not follow it. */
export async function unfollowVenue(db: Database, ctx: ClubContext, venueId: string) {
  requireAdmin(ctx)
  const id = assertId(venueId, 'Venue')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .delete(venueFollows)
      .where(and(eq(venueFollows.clubId, ctx.clubId), eq(venueFollows.venueId, id)))
      .returning({ venueId: venueFollows.venueId })
    if (r.length === 0) throw new NotificationError('not_following')
  })
}
