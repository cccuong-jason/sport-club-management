import { PushSubscriptionInput, type PushSubscriptionView } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import { withUser, type Database } from '../../db/client'
import { pushSubscriptions } from '../../db/notification-schema'
import type { UserContext } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import { uuidv7 } from '../domain/ids'

/**
 * Registers a browser push subscription for the caller. Registering the same
 * endpoint again refreshes its keys and returns the same id (`created: false`),
 * so client retries are safe. If another account registered the endpoint
 * before, the worker sends only to the latest registration.
 */
export async function registerPushSubscription(
  db: Database,
  ctx: UserContext,
  raw: PushSubscriptionInput,
): Promise<PushSubscriptionView & { created: boolean }> {
  const input = PushSubscriptionInput.parse(raw)
  const expiresAt =
    input.expirationTime === null || input.expirationTime === undefined
      ? null
      : new Date(input.expirationTime)
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx
      .insert(pushSubscriptions)
      .values({
        id: uuidv7(),
        userId: ctx.userId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.userId, pushSubscriptions.endpoint],
        set: { p256dh: input.keys.p256dh, auth: input.keys.auth, expiresAt },
      })
      .returning({
        id: pushSubscriptions.id,
        createdAt: pushSubscriptions.createdAt,
        created: sql<boolean>`(xmax = 0)`,
      })
    return { id: row!.id, createdAt: row!.createdAt.toISOString(), created: Boolean(row!.created) }
  })
}

/** Removes one of the caller's subscriptions; anyone else's is "not found". */
export async function unregisterPushSubscription(
  db: Database,
  ctx: UserContext,
  subscriptionId: string,
): Promise<void> {
  const id = assertId(subscriptionId, 'Push subscription')
  await withUser(db, ctx, async (tx) => {
    const r = await tx
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, ctx.userId)))
      .returning({ id: pushSubscriptions.id })
    if (r.length === 0) throw notFound('Push subscription')
  })
}

/**
 * The caller's registration of this browser, or null. A browser can hold a subscription that
 * belongs to somebody who signed in on it before: that is not the caller's.
 */
export async function findPushSubscription(
  db: Database,
  ctx: UserContext,
  endpoint: string,
): Promise<string | null> {
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.userId, ctx.userId), eq(pushSubscriptions.endpoint, endpoint)),
      )
    return row?.id ?? null
  })
}
