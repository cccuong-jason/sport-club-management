import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { notifications } from '../../db/schema'
import { inboxOf, withInbox, type InboxContext } from './inbox'
import { assertId, notFound } from '../../repositories/guards'

/**
 * The service worker showed one of the caller's notifications (push receipt, ADR 0030).
 * Idempotent: the first receipt's time is kept. A pending SMS fallback for it is then
 * skipped. Anyone else's notification, or one in another club, is "not found".
 */
export async function acknowledgeNotification(
  db: Database,
  ctx: InboxContext,
  id: string,
): Promise<void> {
  const nid = assertId(id, 'Notification')
  await withInbox(db, ctx, async (tx) => {
    const r = await tx
      .update(notifications)
      .set({ acknowledgedAt: sql`coalesce(${notifications.acknowledgedAt}, now())` })
      .where(
        and(inboxOf(ctx), eq(notifications.recipientId, ctx.userId), eq(notifications.id, nid)),
      )
      .returning({ id: notifications.id })
    if (r.length === 0) throw notFound('Notification')
  })
}
