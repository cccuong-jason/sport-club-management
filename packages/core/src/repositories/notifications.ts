import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { clubMembers, notifications } from '../db/schema'
import type { ClubContext } from '../domain/context'
import { assertId, notFound } from './guards'

export type NotificationType = (typeof notifications.$inferSelect)['type']

/** Values for a notification message. `amount` is integer VND. */
export type NotificationParams = Record<string, string | number>

export type NotificationView = {
  id: string
  type: NotificationType
  /** Key under `Notifications.messages` in the web messages files; clients render it per locale. */
  messageKey: string
  params: NotificationParams
  link: string | null
  readAt: Date | null
  createdAt: Date
}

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
  ctx: ClubContext,
  opts: { limit?: number } = {},
): Promise<{ items: NotificationView[]; unread: number }> {
  return withClub(db, ctx, async (tx) => {
    const mine = and(
      eq(notifications.clubId, ctx.clubId),
      eq(notifications.recipientId, ctx.userId),
    )
    const items = await tx
      .select({
        id: notifications.id,
        type: notifications.type,
        messageKey: notifications.messageKey,
        params: notifications.params,
        link: notifications.link,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(mine)
      .orderBy(desc(notifications.createdAt))
      .limit(Math.min(opts.limit ?? 20, 100))
    const [u] = await tx
      .select({ n: count() })
      .from(notifications)
      .where(and(mine, isNull(notifications.readAt)))
    return { items, unread: u?.n ?? 0 }
  })
}

/** Marks one of the acting user's own notifications as read. */
export async function markNotificationRead(db: Database, ctx: ClubContext, id: string) {
  const nid = assertId(id, 'Notification')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.clubId, ctx.clubId),
          eq(notifications.recipientId, ctx.userId),
          eq(notifications.id, nid),
        ),
      )
      .returning({ id: notifications.id })
    if (r.length === 0) throw notFound('Notification')
  })
}

/** Marks all of the acting user's notifications in this club as read. Nobody else's. */
export async function markAllNotificationsRead(db: Database, ctx: ClubContext) {
  await withClub(db, ctx, (tx) =>
    tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.clubId, ctx.clubId),
          eq(notifications.recipientId, ctx.userId),
          isNull(notifications.readAt),
        ),
      ),
  )
}
