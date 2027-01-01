import type { PushTestResult } from '@scm/contract'
import { and, eq, inArray } from 'drizzle-orm'
import { withUser, type Database } from '../../db/client'
import { mobileDevices, pushSubscriptions } from '../../db/notification-schema'
import type { UserContext } from '../../domain/context'
import type { FcmClient } from '../channels/fcm'
import { pushToDevices } from '../channels/mobile-push'
import {
  buildPushPayload,
  isWebPushConfigured,
  pushToTargets,
  type WebPushConfig,
} from '../channels/web-push'
import { PUSH_PLATFORMS } from '../domain/devices'
import { uuidv7 } from '../domain/ids'
import { NotificationError } from '../errors'

/** The test message's key under Notifications.messages. */
export const PUSH_TEST_MESSAGE_KEY = 'pushTest'
/** A test that cannot arrive within a few minutes is not worth delivering later. */
const TEST_TTL_SECONDS = 300

export class PushNotConfiguredError extends Error {
  readonly code = 'channel_not_configured' as const
  constructor() {
    super('This push channel is not configured')
    this.name = 'PushNotConfiguredError'
  }
}

/**
 * Sends a test notification to each of the caller's browsers now (not through the
 * delivery queue, and never into the inbox) and reports what the push services said. Gone
 * subscriptions (404/410) are deleted, like the worker does. No subscription:
 * `no_push_subscription`. No VAPID keys: PushNotConfiguredError (503).
 */
export async function sendTestPush(
  db: Database,
  ctx: UserContext,
  cfg: WebPushConfig,
  now: Date = new Date(),
): Promise<PushTestResult> {
  if (!isWebPushConfigured(cfg)) throw new PushNotConfiguredError()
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
  if (f.misconfigured) throw new PushNotConfiguredError()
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

/**
 * The same for the caller's installed apps (ADR 0082). Without a service account, or with only
 * devices of a platform there is no push service for: PushNotConfiguredError.
 */
export async function sendDeviceTestPush(
  db: Database,
  ctx: UserContext,
  client: FcmClient,
  now: Date = new Date(),
): Promise<PushTestResult> {
  if (!client.configured) throw new PushNotConfiguredError()
  const devices = await withUser(db, ctx, (tx) =>
    tx
      .select({
        id: mobileDevices.id,
        platform: mobileDevices.platform,
        token: mobileDevices.token,
        locale: mobileDevices.locale,
      })
      .from(mobileDevices)
      .where(eq(mobileDevices.userId, ctx.userId)),
  )
  if (devices.length === 0) throw new NotificationError('no_push_subscription')
  if (!devices.some((d) => PUSH_PLATFORMS.includes(d.platform))) throw new PushNotConfiguredError()
  const f = await pushToDevices(
    client,
    devices,
    { messageKey: PUSH_TEST_MESSAGE_KEY, notificationId: uuidv7(), params: {}, clubId: null },
    { ttlSeconds: TEST_TTL_SECONDS, high: false },
  )
  await withUser(db, ctx, async (tx) => {
    const mine = eq(mobileDevices.userId, ctx.userId)
    if (f.gone.length > 0) {
      await tx.delete(mobileDevices).where(and(mine, inArray(mobileDevices.id, f.gone)))
    }
    if (f.delivered.length > 0) {
      await tx
        .update(mobileDevices)
        .set({ lastSuccessAt: now })
        .where(and(mine, inArray(mobileDevices.id, f.delivered)))
    }
  })
  // The service account was refused for every device: nothing the person can do about it.
  if (
    f.delivered.length + f.gone.length === 0 &&
    f.failures.every((x) => !x.ok && x.code === 'channel_not_configured')
  ) {
    throw new PushNotConfiguredError()
  }
  return { devices: devices.length, delivered: f.delivered.length, removed: f.gone.length }
}
