import { and, eq, sql } from 'drizzle-orm'
import { withClub, type Database } from '../../db/client'
import { notifications } from '../../db/schema'
import type { ClubContext } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'

/**
 * The service worker showed one of the caller's notifications (push receipt, ADR 0030).
 * Idempotent: the first receipt's time is kept. A pending SMS fallback for it is then
 * skipped. Anyone else's notification, or one in another club, is "not found".
 */
export async function acknowledgeNotification(
  db: Database,
  ctx: ClubContext,
  id: string,
): Promise<void> {
  const nid = assertId(id, 'Notification')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .update(notifications)
      .set({ acknowledgedAt: sql`coalesce(${notifications.acknowledgedAt}, now())` })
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
