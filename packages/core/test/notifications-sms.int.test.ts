/**
 * Critical notifications end to end on PGlite (ADR 0030): routing through the dispatcher
 * (push now, SMS fallback later, SMS at once without push), fallbacks skipped after a read
 * or a push receipt, the per-user SMS cap in the worker, SMS records on settle, push
 * receipts scoped to the recipient and club, and the test-push API's subscription hygiene.
 */
import { createECDH, randomBytes } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { notificationDeliveries, pushSubscriptions } from '../src/db/notification-schema'
import { notifications, users } from '../src/db/schema'
import { smsDailyUsage, smsMessages } from '../src/db/sms-schema'
import * as m from '../src/matches/repository'
import {
  acknowledgeNotification,
  deliverDue,
  dispatchOutbox,
  fakeChannels,
  monotonicUuidv7 as uuidv7,
  NotificationError,
  publishEvent,
  registerPushSubscription,
  sendTestPush,
  smsChannel,
  WebPushNotConfiguredError,
  type ChannelRegistry,
  type FetchLike,
} from '../src/notifications'
import { markNotificationRead } from '../src/repositories'
import { fakeSmsProvider, type FakeSmsProvider } from '../src/sms'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const MIN = 60_000
const T0 = new Date('2027-04-01T03:00:00Z') // 10:00 local
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN)

let host: string
let guest: string
let alice: string // host admin: phone and push
let bob: string // host member: phone, no push
let carol: string // guest admin: push only
let dave: string // guest member: nothing but the inbox

let fakes: ReturnType<typeof fakeChannels>
let provider: FakeSmsProvider
let channels: ChannelRegistry
let prefix = ''
let run_ = 0

const b64url = (b: Buffer) => b.toString('base64url')
/** Node drops leading zero bytes (1 key in 256); web-push only takes the full 32 bytes. */
const padded = (key: Buffer) => Buffer.concat([Buffer.alloc(32 - key.length), key])
function browserKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) }
}
function vapidKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(padded(ecdh.getPrivateKey())),
  }
}

async function subscribe(userId: string, name: string) {
  return registerPushSubscription(
    t.db,
    { userId },
    { endpoint: `https://push.example.test/${name}`, keys: browserKeys() },
  )
}

/** A match.starting_soon event for both clubs, dispatched; returns the notifications. */
async function startingSoon(now: Date, matchId: string = uuidv7()) {
  await withClub(t.db, ctxOf(host, alice, 'admin'), (tx) =>
    publishEvent(tx, {
      code: 'match.starting_soon',
      params: {
        matchId,
        hostClubId: host,
        guestClubId: guest,
        venueName: 'Pitch 7',
        startsAt: new Date(now.getTime() + 180 * MIN).toISOString(),
        endsAt: new Date(now.getTime() + 270 * MIN).toISOString(),
      },
      audienceClubIds: [host, guest],
      subject: { type: 'match', id: matchId },
      dedupeKey: `test:${matchId}`,
      occurredAt: now,
    }),
  )
  await dispatchOutbox(t.db, { now })
  return t.raw
    .select()
    .from(notifications)
    .where(
      and(
        sql`${notifications.params}->>'matchId' = ${matchId}`,
        sql`${notifications.messageKey} like 'matchStartingSoon%'`,
      ),
    )
}

const deliveriesOf = (notificationIds: string[]) =>
  t.raw
    .select()
    .from(notificationDeliveries)
    .where(inArray(notificationDeliveries.notificationId, notificationIds))

const run = (now: Date, smsCaps = { perUserPerDay: 4, globalPerDay: 300 }) =>
  deliverDue(t.db, { channels, now: () => now, limit: 500, smsCaps })

beforeAll(async () => {
  t = await createTestDb()
  alice = await seedUser(t, 'Alice', { verifiedPhone: false })
  bob = await seedUser(t, 'Bob', { verifiedPhone: false })
  carol = await seedUser(t, 'Carol', { verifiedPhone: false })
  dave = await seedUser(t, 'Dave', { verifiedPhone: false })
  host = await seedClub(t, 'Host FC', alice)
  guest = await seedClub(t, 'Guest FC', carol)
  await seedMember(t, host, bob)
  await seedMember(t, guest, dave)
  await t.raw.update(users).set({ phoneNumber: '0912345678' }).where(eq(users.id, alice))
  await t.raw.update(users).set({ phoneNumber: '+84 98 765 4321' }).where(eq(users.id, bob))
  // A landline is not an SMS address.
  await t.raw.update(users).set({ phoneNumber: '028 3822 1234' }).where(eq(users.id, dave))
  await subscribe(alice, 'alice-phone')
  await subscribe(carol, 'carol-phone')
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  fakes = fakeChannels()
  prefix = `sms${++run_}`
  provider = fakeSmsProvider({ idPrefix: prefix })
  channels = { ...fakes, sms: smsChannel({ provider }) }
  await t.raw
    .update(notificationDeliveries)
    .set({ status: 'cancelled', leaseUntil: null })
    .where(inArray(notificationDeliveries.status, ['pending', 'sending']))
  await t.raw.delete(smsDailyUsage)
  await t.raw.execute(sql`delete from notification_rate_windows`)
})

describe('routing through the dispatcher', () => {
  test('push now and an SMS fallback later; SMS at once without push; nothing for a landline', async () => {
    const ns = await startingSoon(T0)
    const byUser = Object.fromEntries(ns.map((n) => [n.recipientId, n.id]))
    expect(Object.keys(byUser).sort()).toEqual([alice, bob, carol, dave].sort())
    const ds = await deliveriesOf(ns.map((n) => n.id))
    const shape = ds
      .map((d) => ({
        who: d.recipientId,
        channel: d.channel,
        offset: (d.notBefore.getTime() - T0.getTime()) / MIN,
        fallbackWhen: d.fallbackWhen,
      }))
      .sort((a, b) => `${a.who}${a.channel}`.localeCompare(`${b.who}${b.channel}`))
    expect(shape).toEqual(
      [
        { who: alice, channel: 'sms', offset: 10, fallbackWhen: 'unacknowledged' },
        { who: alice, channel: 'web_push', offset: 0, fallbackWhen: null },
        { who: bob, channel: 'sms', offset: 0, fallbackWhen: null },
        { who: carol, channel: 'web_push', offset: 0, fallbackWhen: null },
      ].sort((a, b) => `${a.who}${a.channel}`.localeCompare(`${b.who}${b.channel}`)),
    )
  })

  test('the SMS goes out as plain text with the delivery id, and is recorded', async () => {
    const ns = await startingSoon(T0)
    const r = await run(T0)
    // Alice's and Carol's push, Bob's direct SMS; Alice's fallback is not due yet.
    expect(r.sent).toBe(3)
    expect(provider.sent).toHaveLength(1)
    const bobSms = (await deliveriesOf(ns.map((n) => n.id))).find(
      (d) => d.recipientId === bob && d.channel === 'sms',
    )!
    expect(provider.sent[0]).toEqual({
      to: '+84987654321',
      text: 'Tran voi Guest FC tai Pitch 7 bat dau luc 13:00 01/04. Hay co mat dung gio.',
      requestId: bobSms.id,
    })
    const [rec] = await t.raw
      .select()
      .from(smsMessages)
      .where(eq(smsMessages.deliveryId, bobSms.id))
    expect(rec).toMatchObject({
      purpose: 'notification',
      messageKey: 'matchStartingSoon',
      provider: 'fake',
      providerMessageId: `${prefix}-1`,
      recipientUserId: bob,
      status: 'accepted',
      segments: 1,
    })
    expect(rec!.destinationMasked).not.toContain('87654321')
  })
})

describe('SMS fallbacks', () => {
  async function aliceFallback(now: Date) {
    const ns = await startingSoon(now)
    const n = ns.find((x) => x.recipientId === alice)!
    await run(now) // primaries go out
    const sms = (await deliveriesOf([n.id])).find((d) => d.channel === 'sms')!
    return { n, sms }
  }

  test('not acknowledged in time: the SMS goes out', async () => {
    const { sms } = await aliceFallback(T0)
    const r = await run(at(10))
    expect(r.sent).toBe(1)
    expect(provider.sent.map((s) => s.requestId)).toContain(sms.id)
  })

  test('answering absent cancels it; a cancellation of the match still goes out', async () => {
    const input = {
      venueId: null,
      venueName: 'Pitch 7',
      startsAt: at(180).toISOString(),
      endsAt: at(270).toISOString(),
      pitchType: 'seven_a_side' as const,
      levelMin: 2,
      levelMax: 3,
      feeSplit: 'split_even' as const,
      pitchFee: 600_000,
      depositAmount: 0,
      lateCancelHours: 24,
      visibility: 'unlisted' as const,
    }
    const draft = await m.createMatchPost(t.db, ctxOf(host, alice, 'admin'), input, at(-60))
    await m.openMatchPost(t.db, ctxOf(host, alice, 'admin'), draft.id, at(-60))
    await m.acceptMatchPost(t.db, ctxOf(guest, carol, 'admin'), draft.shareToken, at(-60))
    const ns = await startingSoon(T0, draft.id)
    const n = ns.find((x) => x.recipientId === alice)!
    expect(n.messageKey).toBe('matchStartingSoonUnanswered')
    await run(T0)
    const smsOf = async (id: string) => (await deliveriesOf([id])).find((d) => d.channel === 'sms')!
    expect((await smsOf(n.id)).status).toBe('pending')

    await m.setMyMatchAttendance(
      t.db,
      ctxOf(host, alice, 'admin'),
      draft.id,
      { state: 'absent' },
      at(5),
    )
    await run(at(10))
    expect(await smsOf(n.id)).toMatchObject({
      status: 'cancelled',
      lastErrorCode: 'recipient_absent',
    })

    await m.cancelMatch(t.db, ctxOf(guest, carol, 'admin'), draft.id, at(20))
    await dispatchOutbox(t.db, { now: at(20) })
    const [c] = await t.raw
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientId, alice),
          eq(notifications.messageKey, 'matchCancelled'),
          sql`${notifications.params}->>'matchId' = ${draft.id}`,
        ),
      )
    await run(at(20))
    await run(at(30))
    expect((await deliveriesOf([c!.id])).map((d) => d.status)).toEqual(['sent', 'sent'])
  })

  test('a push receipt cancels it', async () => {
    const { n, sms } = await aliceFallback(at(60))
    await acknowledgeNotification(t.db, ctxOf(host, alice), n.id)
    const before = provider.sent.length
    const r = await run(at(75))
    expect(r.skipped).toBe(1)
    expect(provider.sent).toHaveLength(before)
    const [d] = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, sms.id))
    expect(d).toMatchObject({ status: 'cancelled', lastErrorCode: 'acknowledged' })
    // No budget was spent on it.
    expect(await t.raw.select().from(smsDailyUsage).where(eq(smsDailyUsage.scope, alice))).toEqual(
      [],
    )
  })

  test('reading it in the app cancels it too', async () => {
    const { n, sms } = await aliceFallback(at(120))
    await markNotificationRead(t.db, ctxOf(host, alice), n.id)
    expect((await run(at(135))).skipped).toBe(1)
    const [d] = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, sms.id))
    expect(d!.lastErrorCode).toBe('acknowledged')
  })

  test('an undelivered-only fallback is cancelled once the push was sent', async () => {
    const { sms } = await aliceFallback(at(180))
    await t.raw
      .update(notificationDeliveries)
      .set({ fallbackWhen: 'undelivered' })
      .where(eq(notificationDeliveries.id, sms.id))
    expect((await run(at(195))).skipped).toBe(1)
    const [d] = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, sms.id))
    expect(d!.lastErrorCode).toBe('primary_delivered')
  })
})

describe('SMS cost guards in the worker', () => {
  test('the per-user cap fails the extra SMS permanently, without calling the provider', async () => {
    const ns1 = await startingSoon(at(300))
    const ns2 = await startingSoon(at(300))
    const r = await run(at(300), { perUserPerDay: 1, globalPerDay: 100 })
    expect(r.capped).toBe(1)
    const bobSms = (await deliveriesOf([...ns1, ...ns2].map((n) => n.id))).filter(
      (d) => d.recipientId === bob && d.channel === 'sms',
    )
    expect(bobSms.map((d) => d.status).sort()).toEqual(['failed', 'sent'])
    expect(bobSms.find((d) => d.status === 'failed')!.lastErrorCode).toBe('sms_user_cap')
    expect(provider.sent.filter((s) => s.to === '+84987654321')).toHaveLength(1)
  })

  test('an exhausted daily budget stops every SMS', async () => {
    await startingSoon(at(400))
    const r = await run(at(400), { perUserPerDay: 4, globalPerDay: 0 })
    expect(r.capped).toBe(1)
    expect(provider.sent).toHaveLength(0)
  })
})

describe('push receipts', () => {
  test('only the recipient, only in the notification’s club; the first time is kept', async () => {
    const ns = await startingSoon(at(500))
    const aliceN = ns.find((n) => n.recipientId === alice)!
    const carolN = ns.find((n) => n.recipientId === carol)!
    // Bob, same club, someone else's notification.
    await expect(acknowledgeNotification(t.db, ctxOf(host, bob), aliceN.id)).rejects.toMatchObject({
      code: 'not_found',
    })
    // Alice in the other club's context, and Alice aimed at club B's notification.
    await expect(
      acknowledgeNotification(t.db, ctxOf(guest, alice), aliceN.id),
    ).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(
      acknowledgeNotification(t.db, ctxOf(host, alice), carolN.id),
    ).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(acknowledgeNotification(t.db, ctxOf(host, alice), 'nope')).rejects.toBeTruthy()
    await acknowledgeNotification(t.db, ctxOf(host, alice), aliceN.id)
    const [first] = await t.raw.select().from(notifications).where(eq(notifications.id, aliceN.id))
    await acknowledgeNotification(t.db, ctxOf(host, alice), aliceN.id)
    const [second] = await t.raw.select().from(notifications).where(eq(notifications.id, aliceN.id))
    expect(first!.acknowledgedAt).not.toBeNull()
    expect(second!.acknowledgedAt).toEqual(first!.acknowledgedAt)
    const [other] = await t.raw.select().from(notifications).where(eq(notifications.id, carolN.id))
    expect(other!.acknowledgedAt).toBeNull()
  })
})

describe('test push', () => {
  const vapid = vapidKeys()
  const cfg = (fetch?: FetchLike) => ({ ...vapid, subject: 'mailto:ops@example.test', fetch })

  test('refused without VAPID keys or without a subscription', async () => {
    await expect(sendTestPush(t.db, { userId: alice }, {})).rejects.toBeInstanceOf(
      WebPushNotConfiguredError,
    )
    const err = await sendTestPush(t.db, { userId: dave }, cfg()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotificationError)
    expect((err as NotificationError).problemCode).toBe('no_push_subscription')
  })

  test('reports per device, deletes gone browsers, marks reached ones; other users untouched', async () => {
    await subscribe(alice, 'alice-old-laptop')
    const urls: string[] = []
    const headers: Record<string, string>[] = []
    const f: FetchLike = async (url, init) => {
      urls.push(url)
      headers.push(init.headers)
      return {
        status: url.endsWith('alice-old-laptop') ? 410 : 201,
        headers: { get: () => null },
        text: async () => '',
      }
    }
    const now = at(600)
    const r = await sendTestPush(t.db, { userId: alice }, cfg(f), now)
    expect(r).toEqual({ devices: 2, delivered: 1, removed: 1 })
    for (const h of headers)
      expect(h).toMatchObject({ TTL: 300, Topic: 'push-test', Urgency: 'normal' })
    expect(urls.sort()).toEqual([
      'https://push.example.test/alice-old-laptop',
      'https://push.example.test/alice-phone',
    ])
    const subs = await t.raw.select().from(pushSubscriptions)
    expect(subs.filter((s) => s.userId === alice).map((s) => s.endpoint)).toEqual([
      'https://push.example.test/alice-phone',
    ])
    expect(subs.find((s) => s.userId === alice)!.lastSuccessAt).toEqual(now)
    expect(subs.filter((s) => s.userId === carol)).toHaveLength(1)
    // Never written to the inbox.
    expect(
      await t.raw
        .select()
        .from(notifications)
        .where(and(eq(notifications.messageKey, 'pushTest'))),
    ).toEqual([])
  })

  test('a push service failing for every device: nothing reached, nothing removed', async () => {
    const f: FetchLike = async () => ({
      status: 500,
      headers: { get: () => null },
      text: async () => '',
    })
    const before = await t.raw
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, carol))
    const r = await sendTestPush(t.db, { userId: carol }, cfg(f), at(700))
    expect(r).toEqual({ devices: 1, delivered: 0, removed: 0 })
    const after = await t.raw
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, carol))
    expect(after).toEqual(before)
  })

  test('broken VAPID keys are not configured', async () => {
    await expect(
      sendTestPush(
        t.db,
        { userId: alice },
        { publicKey: 'x', privateKey: 'y', subject: 'mailto:a@b.c' },
      ),
    ).rejects.toBeInstanceOf(WebPushNotConfiguredError)
  })
})
