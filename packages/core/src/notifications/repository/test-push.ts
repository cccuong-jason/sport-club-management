import type { PushTestResult } from '@scm/contract'
import { and, eq, inArray } from 'drizzle-orm'
import { withUser, type Database } from '../../db/client'
import { pushSubscriptions } from '../../db/notification-schema'
import type { UserContext } from '../../domain/context'
import {
  buildPushPayload,
  isWebPushConfigured,
  pushToTargets,
  type WebPushConfig,
} from '../channels/web-push'
import { uuidv7 } from '../domain/ids'
import { NotificationError } from '../errors'

/** The test message's key under Notifications.messages. */
export const PUSH_TEST_MESSAGE_KEY = 'pushTest'
/** A test that cannot arrive within a few minutes is not worth delivering later. */
const TEST_TTL_SECONDS = 300

export class WebPushNotConfiguredError extends Error {
  readonly code = 'channel_not_configured' as const
  constructor() {
    super('Web push is not configured')
    this.name = 'WebPushNotConfiguredError'
  }
}

/**
 * Sends a test notification to each of the caller's browsers now (not through the
 * delivery queue, and never into the inbox) and reports what the push services said. Gone
 * subscriptions (404/410) are deleted, like the worker does. No subscription:
 * `no_push_subscription`. No VAPID keys: WebPushNotConfiguredError (503).
 */
export async function sendTestPush(
  db: Database,
  ctx: UserContext,
  cfg: WebPushConfig,
  now: Date = new Date(),
): Promise<PushTestResult> {
  if (!isWebPushConfigured(cfg)) throw new WebPushNotConfiguredError()
  const targets = await withUser(db, ctx, (tx) =>
    tx
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, ctx.userId)),
  )
  if (targets.length === 0) throw new NotificationError('no_push_subscription')
  const id = uuidv7()
  const payload = buildPushPayload({
    notificationId: id,
    clubId: null,
    category: 'club',
    messageKey: PUSH_TEST_MESSAGE_KEY,
    params: {},
    link: null,
    receipt: false,
  })!
  const f = await pushToTargets(cfg, targets, payload.json, {
    ttlSeconds: TEST_TTL_SECONDS,
    urgency: 'normal',
    topic: 'push-test',
  })
  if (f.misconfigured) throw new WebPushNotConfiguredError()
  await withUser(db, ctx, async (tx) => {
    if (f.gone.length > 0) {
      await tx
        .delete(pushSubscriptions)
        .where(and(eq(pushSubscriptions.userId, ctx.userId), inArray(pushSubscriptions.id, f.gone)))
    }
    if (f.delivered.length > 0) {
      await tx
        .update(pushSubscriptions)
        .set({ lastSuccessAt: now })
        .where(
          and(eq(pushSubscriptions.userId, ctx.userId), inArray(pushSubscriptions.id, f.delivered)),
        )
    }
  })
  return { devices: targets.length, delivered: f.delivered.length, removed: f.gone.length }
}
