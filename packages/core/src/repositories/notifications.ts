import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { clubMembers, notifications } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import { inboxOf, withInbox, type InboxContext } from '../notifications/repository/inbox'
import { decodeCursor, encodeCursor } from '../notifications/domain/cursor'
import { assertId, isUuid, notFound } from './guards'

export type NotificationType = (typeof notifications.$inferSelect)['type']

/** Values for a notification message. `amount` is integer VND. */
export type NotificationParams = Record<string, string | number>

export type NotificationView = {
  id: string
  /** The club it belongs to; null for the person's own (ADR 0053). */
  clubId: string | null
  /** The game it is about, when there is one. */
  gameId: string | null
  type: NotificationType
  /** Null for notifications written before categories existed (ADR 0029). */
  category: string | null
  /** Key under `Notifications.messages` in the web messages files; clients render it per locale. */
  messageKey: string
  params: NotificationParams
  link: string | null
  readAt: Date | null
  createdAt: Date
}

const COLUMNS = {
  id: notifications.id,
  clubId: notifications.clubId,
  type: notifications.type,
  category: notifications.category,
  messageKey: notifications.messageKey,
  params: notifications.params,
  link: notifications.link,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
}

const gameIdOf = ({ gameId }: NotificationParams) =>
  typeof gameId === 'string' && isUuid(gameId) ? gameId : null
const toView = (row: Omit<NotificationView, 'gameId'>): NotificationView => ({
  ...row,
  gameId: gameIdOf(row.params),
})

/**
 * Notifies members of the context club. `'members'` means every active member
 * of this club, never anyone else; explicit ids are filtered to this club's
 * active members.
 */
export async function notifyInTx(
  tx: Tx,
  clubId: string,
  input: {
    to: 'members' | string[]
    /** Message key, never display text: clients render it in the reader's locale. */
    messageKey: string
    params?: NotificationParams
    type?: NotificationType
    link?: string | null
    exclude?: string[]
  },
): Promise<number> {
  if (input.to !== 'members' && input.to.length === 0) return 0
  const rows = await tx
    .select({ userId: clubMembers.userId })
    .from(clubMembers)
    .where(
      and(
        eq(clubMembers.clubId, clubId),
        eq(clubMembers.status, 'active'),
        input.to === 'members' ? undefined : inArray(clubMembers.userId, input.to),
      ),
    )
  const recipients = rows.map((r) => r.userId).filter((id) => !input.exclude?.includes(id))
  if (recipients.length === 0) return 0
  await tx.insert(notifications).values(
    recipients.map((recipientId) => ({
      clubId,
      recipientId,
      type: input.type ?? 'info',
      messageKey: input.messageKey,
      params: input.params ?? {},
      link: input.link ?? null,
    })),
  )
  return recipients.length
}

export async function notify(
  db: Database,
  ctx: ClubContext,
  input: Parameters<typeof notifyInTx>[2],
): Promise<number> {
  return withClub(db, ctx, (tx) => notifyInTx(tx, ctx.clubId, input))
}

export async function listMyNotifications(
  db: Database,
  ctx: InboxContext,
  opts: { limit?: number } = {},
): Promise<{ items: NotificationView[]; unread: number }> {
  return withInbox(db, ctx, async (tx) => {
    const mine = inboxOf(tx, ctx)
    const items = await tx
      .select(COLUMNS)
      .from(notifications)
      .where(mine)
      .orderBy(desc(notifications.createdAt))
      .limit(Math.min(opts.limit ?? 20, 100))
    const [u] = await tx
      .select({ n: count() })
      .from(notifications)
      .where(and(mine, isNull(notifications.readAt)))
    return { items: items.map(toView), unread: u?.n ?? 0 }
  })
}

/**
 * Marks one of the acting user's own notifications as read, and says what it is about. Idempotent:
 * the first read time stays.
 */
export async function markNotificationRead(
  db: Database,
  ctx: InboxContext,
  id: string,
): Promise<Pick<NotificationView, 'clubId' | 'gameId'>> {
  const nid = assertId(id, 'Notification')
  return withInbox(db, ctx, async (tx) => {
    const r = await tx
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
      .where(and(inboxOf(tx, ctx), eq(notifications.id, nid)))
      .returning({ clubId: notifications.clubId, params: notifications.params })
    if (!r[0]) throw notFound('Notification')
    return { clubId: r[0].clubId, gameId: gameIdOf(r[0].params) }
  })
}

/** Marks all of the acting user's notifications in this inbox as read. Nobody else's. */
export async function markAllNotificationsRead(db: Database, ctx: InboxContext): Promise<number> {
  return withInbox(db, ctx, async (tx) => {
    const r = await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(inboxOf(tx, ctx), isNull(notifications.readAt)))
      .returning({ id: notifications.id })
    return r.length
  })
}

/**
 * A page of the acting user's notifications in this inbox, newest first, with
 * a keyset cursor (created_at, id) and the unread count. A cursor that this
 * code did not make is a validation error.
 */
export async function listNotificationsPage(
  db: Database,
  ctx: InboxContext,
  opts: { limit?: number; cursor?: string; unreadOnly?: boolean } = {},
): Promise<{ items: NotificationView[]; unread: number; nextCursor: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100)
  const cursor = opts.cursor === undefined ? null : decodeCursor(opts.cursor)
  if (opts.cursor !== undefined && !cursor) {
    throw new DomainError('validation_failed', 'Invalid cursor')
  }
  return withInbox(db, ctx, async (tx) => {
    const mine = inboxOf(tx, ctx)
    const rows = await tx
      .select(COLUMNS)
      .from(notifications)
      .where(
        and(
          mine,
          opts.unreadOnly ? isNull(notifications.readAt) : undefined,
          cursor
            ? // The cursor holds milliseconds, the column microseconds: compare with the row itself,
              // or rows written in the same millisecond would be skipped.
              sql`(${notifications.createdAt}, ${notifications.id}) < (coalesce((select c.created_at from notifications c where c.id = ${cursor.id}), ${cursor.createdAt.toISOString()}::timestamptz), ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1)
    const items = rows.slice(0, limit)
    const last = items[items.length - 1]
    const [u] = await tx
      .select({ n: count() })
      .from(notifications)
      .where(and(mine, isNull(notifications.readAt)))
    return {
      items: items.map(toView),
      unread: u?.n ?? 0,
      nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
    }
  })
}
