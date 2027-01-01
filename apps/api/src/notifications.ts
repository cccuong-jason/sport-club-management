import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  DeviceView,
  MarkAllReadResponse,
  MyNotificationPage,
  NotificationPage,
  NotificationPreferences,
  PushSubscriptionView,
  PushTestResult,
  SmsWebhookAck,
  SmsWebhookParams,
  SmsWebhookQuery,
  VapidKeyResponse,
  VenueFollowList,
  VenueFollowView,
  notificationRoutes,
} from '@scm/contract'
import { timingSafeEqual } from 'node:crypto'
import {
  acknowledgeNotification,
  applySmsDeliveryReports,
  fcmClient,
  registerDevice,
  sendDeviceTestPush,
  unregisterDevice,
  sendTestPush,
  PushNotConfiguredError,
  followVenue,
  getNotificationPreferences,
  listNotificationsPage,
  listVenueFollows,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushSubscription,
  resolveClubContext,
  unfollowVenue,
  unregisterPushSubscription,
  updateNotificationPreferences,
  type ClubContext,
  type Database,
  type FcmClient,
  type SmsProvider,
  type UserContext,
  type WebPushConfig,
} from '@scm/core'
import type { Authenticator } from './auth'
import { HttpProblem } from './problem'
import { fixedWindowLimiter, sharedLimiter, type RateLimiter } from './rate-limit'
import { reply } from './respond'

export type NotificationDeps = {
  db: Database | null
  auth: Authenticator
  /** VAPID application server key for browsers; null when web push is not configured. */
  vapidPublicKey: string | null
  /** Full VAPID keys for the test push (ADR 0030); without them it answers 503. */
  webPush?: WebPushConfig
  /** FCM for the test push to the mobile app (ADR 0082); without it that answers 503. */
  fcm?: FcmClient
  /** SMS delivery reports (ADR 0030); without a provider or token the webhook answers 503. */
  sms?: { provider: SmsProvider; webhookToken: string | null } | null
  /** Test pushes per user, browsers and devices together (default 5 per 10 minutes). */
  testPushLimiter?: RateLimiter
  now?: () => Date
}

/** Constant-time comparison of a presented token with the configured one. */
export function tokenMatches(presented: string | undefined, expected: string): boolean {
  if (!presented) return false
  const a = Buffer.from(presented)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

type RouteName = keyof typeof notificationRoutes

/** Dates become ISO strings, exactly as they will travel. */
const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown, status: 200 | 201 = 200) {
  return reply(c, schema, json<z.input<S>>(value), status)
}

/** OpenAPI path template to Hono's: /v1/clubs/{clubId} -> /v1/clubs/:clubId */
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

/**
 * Notifications API (ADR 0029, 0086): the caller's inbox, whole and per club, their
 * preferences and push subscriptions, and the venues a club follows.
 * Everything is scoped to the caller: user-owned rows by user id (RLS on
 * app.user_id), club-owned rows by the club in the path (not a member: 404).
 */
export function mountNotificationRoutes(app: Hono, deps: NotificationDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  async function user(c: Context): Promise<UserContext> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return { userId: who.userId }
  }

  async function club(
    c: Context,
    route: { params: z.ZodObject },
  ): Promise<{ ctx: ClubContext; p: Record<string, string> }> {
    const who = await user(c)
    const p = route.params.parse(c.req.param()) as Record<string, string>
    const { ctx } = await resolveClubContext(db(), who, p.clubId)
    if (!ctx || ctx.clubId !== p.clubId) throw new HttpProblem('not_found')
    return { ctx, p }
  }

  async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
    return schema.parse(raw)
  }

  const now = () => (deps.now ?? (() => new Date()))()
  // One budget across API instances when there is a database (ADR 0031).
  const testBudget = { limit: 5, windowMs: 10 * 60_000 }
  const testLimiter =
    deps.testPushLimiter ??
    (deps.db
      ? sharedLimiter(deps.db, { scope: 'push:test', ...testBudget })
      : fixedWindowLimiter(testBudget))

  async function testPush(c: Context, run: (me: UserContext) => Promise<PushTestResult>) {
    const me = await user(c)
    const decision = await testLimiter.take(`user:${me.userId}`, now().getTime())
    if (!decision.allowed) {
      c.header('retry-after', String(Math.ceil(decision.resetMs / 1000)))
      throw new HttpProblem('too_many_requests')
    }
    try {
      return send(c, PushTestResult, await run(me))
    } catch (e) {
      if (e instanceof PushNotConfiguredError) {
        throw new HttpProblem('unavailable', e.message, undefined, 'channel_not_configured')
      }
      throw e
    }
  }

  const r = notificationRoutes
  const handlers: Record<RouteName, (c: Context) => Promise<Response>> = {
    listNotifications: async (c) => {
      const { ctx } = await club(c, r.listNotifications)
      const q = r.listNotifications.query.parse(c.req.query())
      return send(c, NotificationPage, await listNotificationsPage(db(), ctx, q))
    },
    markNotificationRead: async (c) => {
      const { ctx, p } = await club(c, r.markNotificationRead)
      await markNotificationRead(db(), ctx, p.notificationId!)
      return c.body(null, 204)
    },
    markAllNotificationsRead: async (c) => {
      const { ctx } = await club(c, r.markAllNotificationsRead)
      return send(c, MarkAllReadResponse, { updated: await markAllNotificationsRead(db(), ctx) })
    },
    // The same functions without a club: everything that is the caller's (ADR 0086).
    listMyNotifications: async (c) => {
      const me = await user(c)
      const q = r.listMyNotifications.query.parse(c.req.query())
      return send(c, MyNotificationPage, await listNotificationsPage(db(), me, q))
    },
    markMyNotificationRead: async (c) => {
      const me = await user(c)
      const p = r.markMyNotificationRead.params.parse(c.req.param())
      await markNotificationRead(db(), me, p.notificationId)
      return c.body(null, 204)
    },
    markAllMyNotificationsRead: async (c) => {
      const me = await user(c)
      return send(c, MarkAllReadResponse, { updated: await markAllNotificationsRead(db(), me) })
    },
    acknowledgeMyNotification: async (c) => {
      const me = await user(c)
      const p = r.acknowledgeMyNotification.params.parse(c.req.param())
      await acknowledgeNotification(db(), me, p.notificationId)
      return c.body(null, 204)
    },
    getNotificationPreferences: async (c) => {
      const me = await user(c)
      return send(c, NotificationPreferences, await getNotificationPreferences(db(), me))
    },
    updateNotificationPreferences: async (c) => {
      const me = await user(c)
      const input = await body(c, r.updateNotificationPreferences.body)
      return send(c, NotificationPreferences, await updateNotificationPreferences(db(), me, input))
    },
    registerPushSubscription: async (c) => {
      const me = await user(c)
      const input = await body(c, r.registerPushSubscription.body)
      const { created, ...view } = await registerPushSubscription(db(), me, input)
      return send(c, PushSubscriptionView, view, created ? 201 : 200)
    },
    unregisterPushSubscription: async (c) => {
      const me = await user(c)
      const p = r.unregisterPushSubscription.params.parse(c.req.param())
      await unregisterPushSubscription(db(), me, p.subscriptionId)
      return c.body(null, 204)
    },
    sendTestPush: async (c) =>
      testPush(c, (me) => sendTestPush(db(), me, deps.webPush ?? {}, now())),
    registerDevice: async (c) => {
      const me = await user(c)
      const input = await body(c, r.registerDevice.body)
      const { created, ...view } = await registerDevice(db(), me, input, now())
      return send(c, DeviceView, view, created ? 201 : 200)
    },
    unregisterDevice: async (c) => {
      const me = await user(c)
      const p = r.unregisterDevice.params.parse(c.req.param())
      await unregisterDevice(db(), me, p.deviceId)
      return c.body(null, 204)
    },
    sendDeviceTestPush: async (c) =>
      testPush(c, (me) => sendDeviceTestPush(db(), me, deps.fcm ?? fcmClient({}), now())),
    acknowledgeNotification: async (c) => {
      const { ctx, p } = await club(c, r.acknowledgeNotification)
      await acknowledgeNotification(db(), ctx, p.notificationId!)
      return c.body(null, 204)
    },
    smsDeliveryReport: async (c) => {
      const { provider } = SmsWebhookParams.parse(c.req.param())
      const sms = deps.sms
      if (!sms || !sms.webhookToken) {
        throw new HttpProblem(
          'unavailable',
          'SMS is not configured',
          undefined,
          'sms_not_configured',
        )
      }
      if (provider !== sms.provider.id) throw new HttpProblem('not_found')
      const query = c.req.query()
      const { token } = SmsWebhookQuery.parse({ token: query.token })
      if (!tokenMatches(token, sms.webhookToken)) {
        throw new HttpProblem('unauthenticated', undefined, undefined, 'webhook_unauthorized')
      }
      const { token: _token, ...rest } = query
      const reports = sms.provider.parseReports({ body: null, query: rest })
      if (!reports) {
        throw new HttpProblem(
          'bad_request',
          'Not a delivery report',
          undefined,
          'webhook_malformed',
        )
      }
      return send(c, SmsWebhookAck, await applySmsDeliveryReports(db(), provider, reports, now()))
    },
    getVapidPublicKey: async (c) => send(c, VapidKeyResponse, { publicKey: deps.vapidPublicKey }),
    listVenueFollows: async (c) => {
      const { ctx } = await club(c, r.listVenueFollows)
      return send(c, VenueFollowList, { items: await listVenueFollows(db(), ctx) })
    },
    followVenue: async (c) => {
      const { ctx, p } = await club(c, r.followVenue)
      return send(c, VenueFollowView, await followVenue(db(), ctx, p.venueId!))
    },
    unfollowVenue: async (c) => {
      const { ctx, p } = await club(c, r.unfollowVenue)
      await unfollowVenue(db(), ctx, p.venueId!)
      return c.body(null, 204)
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [RouteName, (c: Context) => Promise<Response>]
  >) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
