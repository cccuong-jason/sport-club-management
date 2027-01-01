import { and, eq, exists, isNull, or, sql } from 'drizzle-orm'
import { withClub, withUser, type Database, type Tx } from '../../db/client'
import { clubMembers, notifications } from '../../db/schema'
import type { ClubContext, UserContext } from '../../domain/context'

/** One club's inbox, or everything that is a person's own (ADR 0086). */
export type InboxContext = ClubContext | UserContext

const inClub = (ctx: InboxContext): ctx is ClubContext => 'clubId' in ctx && !!ctx.clubId

/**
 * Notifications of this inbox, all addressed to the acting user. In a club: the club's and the
 * ones without a club (games individual players join, ADR 0053). Without a club: those, and the
 * ones of every club the person is an active member of. Row security holds the same line
 * (`notifications_member*`).
 */
export const inboxOf = (tx: Tx, ctx: InboxContext) =>
  and(
    eq(notifications.recipientId, ctx.userId),
    or(
      isNull(notifications.clubId),
      inClub(ctx)
        ? eq(notifications.clubId, ctx.clubId)
        : exists(
            tx
              .select({ one: sql`1` })
              .from(clubMembers)
              .where(
                and(
                  eq(clubMembers.clubId, notifications.clubId),
                  eq(clubMembers.userId, ctx.userId),
                  eq(clubMembers.status, 'active'),
                ),
              ),
          ),
    ),
  )

export function withInbox<T>(db: Database, ctx: InboxContext, fn: (tx: Tx) => PromiseLike<T>) {
  return inClub(ctx) ? withClub(db, ctx, fn) : withUser(db, ctx, fn)
}
