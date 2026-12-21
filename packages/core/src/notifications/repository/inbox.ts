import { eq, isNull, or } from 'drizzle-orm'
import { withClub, withUser, type Database, type Tx } from '../../db/client'
import { notifications } from '../../db/schema'
import type { ClubContext, UserContext } from '../../domain/context'

/** A club inbox, or a person's own inbox outside any club (ADR 0053). */
export type InboxContext = ClubContext | UserContext

const inClub = (ctx: InboxContext): ctx is ClubContext => 'clubId' in ctx && !!ctx.clubId

/**
 * Notifications of this inbox: in a club, the club's and the person's own ones (club_id null,
 * games individual players join); outside a club, only their own.
 */
export const inboxOf = (ctx: InboxContext) =>
  inClub(ctx)
    ? or(eq(notifications.clubId, ctx.clubId), isNull(notifications.clubId))
    : isNull(notifications.clubId)

export function withInbox<T>(db: Database, ctx: InboxContext, fn: (tx: Tx) => PromiseLike<T>) {
  return inClub(ctx) ? withClub(db, ctx, fn) : withUser(db, ctx, fn)
}
