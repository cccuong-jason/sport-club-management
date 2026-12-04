/**
 * Sending deliveries on PGlite: claim/send/settle with fake channels, retry
 * with backoff, permanent failures, retries exhausted, expiry, per-channel
 * rate limits, digests of bursts, lease recovery, concurrent workers, push
 * subscription hygiene, quiet hours and preferences through the dispatcher.
 */
import type { ExternalChannelKind } from '@scm/contract'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import {
  notificationDeliveries,
  notificationDeliveryAttempts,
  notificationRateWindows,
  pushSubscriptions,
  venueFollows,
} from '../src/db/notification-schema'
import { outboxPending } from '../src/db/outbox-schema'
import { notifications, users } from '../src/db/schema'
import {
  deliverDue,
  dispatchOutbox,
  fakeChannels,
  publishEvent,
  registerPushSubscription,
  updateNotificationPreferences,
  monotonicUuidv7 as uuidv7,
  type ChannelRegistry,
  type FakeChannel,
} from '../src/notifications'
import {
  createTestDb,
  ctxOf,
  seedClub,
  seedMember,
  seedUser,
  seedVenue,
  type TestDb,
} from './helpers/db'

let t: TestDb
const MIN = 60_000
const T0 = new Date('2027-03-01T03:00:00Z') // 10:00 local
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN)

let clubId: string
let otherClubId: string
let alice: string
let bob: string
let carol: string
const VENUE_ID = '7d0c4bde-3f2a-4c55-9a51-333333333333'

let ch: ChannelRegistry & Record<ExternalChannelKind, FakeChannel>

type SeedOpts = {
  recipient?: string
  club?: string
  channel?: ExternalChannelKind
  digestible?: boolean
  dueAt?: Date
  expiresAt?: Date | null
  category?: 'matches' | 'venues' | 'payments'
}

/** One notification + one pending delivery, written as superuser. */
async function seedDelivery(o: SeedOpts = {}) {
  const nid = uuidv7()
  const did = uuidv7()
  const club = o.club ?? clubId
  await t.raw.insert(notifications).values({
    id: nid,
    clubId: club,
    recipientId: o.recipient ?? alice,
    messageKey: 'matchAccepted',
    params: { opponent: 'Guest FC' },
    category: o.category ?? 'matches',
  })
  await t.raw.insert(notificationDeliveries).values({
    id: did,
    clubId: club,
    notificationId: nid,
    recipientId: o.recipient ?? alice,
    channel: o.channel ?? 'email',
    category: o.category ?? 'matches',
    digestible: o.digestible ?? false,
    notBefore: o.dueAt ?? at(0),
    nextAttemptAt: o.dueAt ?? at(0),
    expiresAt: o.expiresAt ?? null,
  })
  return did
}

const delivery = async (id: string) =>
  (await t.raw.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]!
const attempts = (id: string) =>
  t.raw
    .select()
    .from(notificationDeliveryAttempts)
    .where(eq(notificationDeliveryAttempts.deliveryId, id))
    .orderBy(notificationDeliveryAttempts.attempt)

const run = (now: Date, extra: Partial<Parameters<typeof deliverDue>[1]> = {}) =>
  deliverDue(t.db, { channels: ch, now: () => now, limit: 500, ...extra })

beforeAll(async () => {
  t = await createTestDb()
  alice = await seedUser(t, 'Alice')
  bob = await seedUser(t, 'Bob')
  carol = await seedUser(t, 'Carol')
  clubId = await seedClub(t, 'Delivery FC', alice)
  otherClubId = await seedClub(t, 'Other FC', carol)
  await seedMember(t, clubId, bob)
  await seedVenue(t, VENUE_ID, 'Pitch 9')
  await t.raw.update(users).set({ phoneNumber: '0912345678' })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  ch = fakeChannels()
  // Settle anything earlier tests left due, then forget the rate windows.
  await t.raw
    .update(notificationDeliveries)
    .set({ status: 'cancelled', leaseUntil: null })
    .where(inArray(notificationDeliveries.status, ['pending', 'sending']))
  await t.raw.delete(notificationRateWindows)
})

describe('one delivery', () => {
  test('a due delivery is sent once and recorded; a future one waits', async () => {
    const due = await seedDelivery()
    const later = await seedDelivery({ dueAt: at(10) })
    const r = await run(at(1))
    expect(r.sent).toBe(1)
    expect(ch.email.sent).toHaveLength(1)
    expect(ch.email.sent[0]).toMatchObject({
      deliveryId: due,
      attempt: 1,
      messageKey: 'matchAccepted',
      params: { opponent: 'Guest FC' },
      recipient: { userId: alice, phone: '0912345678' },
    })
    expect(await delivery(due)).toMatchObject({ status: 'sent', attempts: 1, leaseUntil: null })
    expect((await delivery(due)).providerMessageId).toBe('fake-1')
    expect(await attempts(due)).toEqual([
      expect.objectContaining({ attempt: 1, outcome: 'sent', errorCode: null, itemCount: 1 }),
    ])
    expect((await delivery(later)).status).toBe('pending')
    // Running again sends nothing more.
    expect((await run(at(2))).sent).toBe(0)
  })

  test('a retryable failure backs off, then succeeds', async () => {
    const id = await seedDelivery()
    ch.email.respond({ ok: false, code: 'provider_unavailable' })
    const r1 = await run(at(1))
    expect(r1.retried).toBe(1)
    const d1 = await delivery(id)
    expect(d1).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastErrorCode: 'provider_unavailable',
    })
    // Zalo policy: base 60 s, so the next try is 30..60 s later.
    const wait = d1.nextAttemptAt.getTime() - at(1).getTime()
    expect(wait).toBeGreaterThanOrEqual(30_000)
    expect(wait).toBeLessThanOrEqual(60_000)
    expect((await run(at(1))).sent).toBe(0) // not yet
    const r2 = await run(new Date(d1.nextAttemptAt.getTime()))
    expect(r2.sent).toBe(1)
    expect((await attempts(id)).map((a) => [a.attempt, a.outcome, a.errorCode])).toEqual([
      [1, 'retry', 'provider_unavailable'],
      [2, 'sent', null],
    ])
  })

  test('a provider Retry-After longer than the backoff wins', async () => {
    const id = await seedDelivery()
    ch.email.respond({ ok: false, code: 'rate_limited', retryAfterMs: 10 * MIN })
    await run(at(1))
    expect((await delivery(id)).nextAttemptAt.toISOString()).toBe(at(11).toISOString())
  })

  test('a permanent failure stops at once', async () => {
    const id = await seedDelivery()
    ch.email.respond({ ok: false, code: 'invalid_address' })
    expect((await run(at(1))).failed).toBe(1)
    expect(await delivery(id)).toMatchObject({ status: 'failed', lastErrorCode: 'invalid_address' })
    expect(await attempts(id)).toEqual([expect.objectContaining({ outcome: 'failed' })])
  })

  test('retries run out after the policy’s attempts', async () => {
    const id = await seedDelivery()
    ch.email.respond(
      ...Array.from({ length: 5 }, () => ({ ok: false as const, code: 'timeout' as const })),
    )
    const policies = { email: { baseMs: 1000, capMs: 1000, maxAttempts: 3 } }
    let now = at(1)
    for (let i = 0; i < 3; i++) {
      await run(now, { policies })
      now = new Date(now.getTime() + 2000)
    }
    expect(await delivery(id)).toMatchObject({
      status: 'failed',
      lastErrorCode: 'retries_exhausted',
      attempts: 3,
    })
    expect(ch.email.sent).toHaveLength(3)
  })

  test('an expired delivery is cancelled without sending; a retry is not scheduled past expiry', async () => {
    const stale = await seedDelivery({ expiresAt: at(0) })
    const soon = await seedDelivery({ expiresAt: at(1.5) })
    ch.email.respond({ ok: false, code: 'provider_unavailable' })
    const r = await run(at(1))
    expect(r.cancelled).toBe(1)
    expect(await delivery(stale)).toMatchObject({ status: 'cancelled', lastErrorCode: 'expired' })
    // The retry would land after expiry (30-60 s backoff vs 30 s left): failed as expired.
    expect(await delivery(soon)).toMatchObject({ status: 'failed', lastErrorCode: 'expired' })
  })

  test('an adapter that throws or hangs is retried as unknown / timeout', async () => {
    const a = await seedDelivery()
    ch.email.respond(() => {
      throw new Error('boom')
    })
    await run(at(1))
    expect(await delivery(a)).toMatchObject({ status: 'pending', lastErrorCode: 'unknown' })
    await t.raw
      .update(notificationDeliveries)
      .set({ status: 'cancelled' })
      .where(eq(notificationDeliveries.id, a))
    const b = await seedDelivery()
    ch.email.respond(() => new Promise(() => {}))
    await run(at(1), { sendTimeoutMs: 20 })
    expect(await delivery(b)).toMatchObject({ status: 'pending', lastErrorCode: 'timeout' })
  })
})

describe('rate limits', () => {
  test('a full window moves the rest to the next window without counting an attempt', async () => {
    const ids = [await seedDelivery(), await seedDelivery({ recipient: bob }), await seedDelivery()]
    const r = await run(at(1), { rateLimits: { email: { limit: 2, windowMs: MIN } } })
    expect(r.sent).toBe(2)
    expect(r.rateLimited).toBe(1)
    const rows = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(inArray(notificationDeliveries.id, ids))
    const waiting = rows.filter((d) => d.status === 'pending')
    expect(waiting).toHaveLength(1)
    expect(waiting[0]!.attempts).toBe(0)
    expect(waiting[0]!.nextAttemptAt.toISOString()).toBe(at(2).toISOString())
    // Other channels have their own budget.
    await seedDelivery({ channel: 'sms' })
    expect((await run(at(1), { rateLimits: { email: { limit: 2, windowMs: MIN } } })).sent).toBe(1)
    // Next window: the waiting one goes.
    expect((await run(at(2), { rateLimits: { email: { limit: 2, windowMs: MIN } } })).sent).toBe(1)
  })
})

describe('digests', () => {
  test('a burst of digestible updates for one person goes out as one summary', async () => {
    const a = await seedDelivery({ digestible: true, category: 'venues' })
    const b = await seedDelivery({ digestible: true, category: 'venues' })
    const c = await seedDelivery({ digestible: true, category: 'venues' })
    const urgent = await seedDelivery({ digestible: false })
    const otherPerson = await seedDelivery({ digestible: true, recipient: bob, category: 'venues' })
    const r = await run(at(1))
    expect(r.digested).toBe(2)
    expect(r.sent).toBe(3) // summary + urgent + bob's single
    const summary = ch.email.sent.find((m) => m.messageKey === 'digest')!
    expect(summary.params).toEqual({ count: 3, category: 'venues' })
    expect(summary.recipient.userId).toBe(alice)
    const lead = summary.deliveryId
    for (const id of [a, b, c].filter((x) => x !== lead)) {
      expect(await delivery(id)).toMatchObject({ status: 'digested', digestedInto: lead })
    }
    expect(await attempts(lead)).toEqual([
      expect.objectContaining({ itemCount: 3, outcome: 'sent' }),
    ])
    expect((await delivery(urgent)).status).toBe('sent')
    expect(ch.email.sent.find((m) => m.deliveryId === otherPerson)!.messageKey).toBe(
      'matchAccepted',
    )
  })

  test('mixed categories are a "mixed" summary; a retried summary is resent as the same summary', async () => {
    await seedDelivery({ digestible: true, category: 'venues' })
    await seedDelivery({ digestible: true, category: 'payments' })
    ch.email.respond({ ok: false, code: 'provider_unavailable' })
    await run(at(1))
    expect(ch.email.sent[0]!.params).toEqual({ count: 2, category: 'mixed' })
    await run(at(5))
    expect(ch.email.sent).toHaveLength(2)
    expect(ch.email.sent[1]).toMatchObject({
      messageKey: 'digest',
      attempt: 2,
      params: { count: 2 },
    })
  })
})

describe('leases and concurrency', () => {
  test('a claim whose worker died is taken over after the lease', async () => {
    const id = await seedDelivery()
    await t.raw
      .update(notificationDeliveries)
      .set({ status: 'sending', attempts: 1, leaseUntil: at(2) })
      .where(eq(notificationDeliveries.id, id))
    expect((await run(at(1))).sent).toBe(0) // still leased
    expect((await run(at(3))).sent).toBe(1)
    expect(await delivery(id)).toMatchObject({ status: 'sent', attempts: 2 })
  })

  test('a worker that lost its lease does not overwrite the new owner', async () => {
    const id = await seedDelivery()
    ch.email.respond(async () => {
      // While this send is in flight, the lease runs out and another claim takes the row.
      await t.raw
        .update(notificationDeliveries)
        .set({ attempts: 2, leaseUntil: at(30) })
        .where(eq(notificationDeliveries.id, id))
      return { ok: true }
    })
    const r = await run(at(1))
    expect(r.sent).toBe(0)
    expect(await delivery(id)).toMatchObject({ status: 'sending', attempts: 2 })
    expect(await attempts(id)).toHaveLength(0)
  })

  test('two workers at once send each delivery exactly once', async () => {
    const ids = await Promise.all(
      Array.from({ length: 8 }, (_, i) => seedDelivery({ recipient: i % 2 ? alice : bob })),
    )
    const [r1, r2] = await Promise.all([run(at(1)), run(at(1))])
    expect(r1.sent + r2.sent).toBe(8)
    expect(new Set(ch.email.sent.map((m) => m.deliveryId))).toEqual(new Set(ids))
    expect(ch.email.sent).toHaveLength(8)
  })
})

describe('web push subscriptions', () => {
  test('gone subscriptions are removed; a shared endpoint goes to its latest owner only', async () => {
    const aliceCtx = { userId: alice }
    const bobCtx = { userId: bob }
    const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }
    const shared = 'https://push.example.test/shared-browser'
    const a1 = await registerPushSubscription(t.db, aliceCtx, { endpoint: shared, keys })
    const a2 = await registerPushSubscription(t.db, aliceCtx, {
      endpoint: 'https://push.example.test/alice-phone',
      keys,
    })
    // Bob signs in on the shared browser later.
    await t.raw
      .update(pushSubscriptions)
      .set({ createdAt: new Date('2020-01-01T00:00:00Z') })
      .where(eq(pushSubscriptions.id, a1.id))
    await registerPushSubscription(t.db, bobCtx, { endpoint: shared, keys })
    const id = await seedDelivery({ channel: 'web_push' })
    ch.web_push.respond((m) => ({
      ok: true,
      goneSubscriptionIds: [],
      deliveredSubscriptionIds: m.recipient.push.map((p) => p.id),
    }))
    await run(at(1))
    expect(ch.web_push.sent[0]!.recipient.push.map((p) => p.id)).toEqual([a2.id])
    // Alice's registration of the browser Bob took over is deleted (one account per device).
    expect(
      await t.raw.select().from(pushSubscriptions).where(eq(pushSubscriptions.id, a1.id)),
    ).toHaveLength(0)
    expect(
      await t.raw.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, shared)),
    ).toHaveLength(1)
    const [sub] = await t.raw
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.id, a2.id))
    expect(sub!.lastSuccessAt?.toISOString()).toBe(at(1).toISOString())

    await seedDelivery({ channel: 'web_push' })
    ch.web_push.respond({ ok: false, code: 'subscription_gone', goneSubscriptionIds: [a2.id] })
    await run(at(2))
    expect(
      await t.raw.select().from(pushSubscriptions).where(eq(pushSubscriptions.id, a2.id)),
    ).toHaveLength(0)
    expect((await delivery(id)).status).toBe('sent')
  })
})

describe('through the dispatcher: quiet hours and preferences', () => {
  async function venueEvent(now: Date) {
    await t.raw.insert(venueFollows).values({ clubId, venueId: VENUE_ID }).onConflictDoNothing()
    const { publishVenueStatusChanged } = await import('../src/notifications/producers/venues')
    const { withVenueWriter } = await import('../src/venue-truth/repository/tx')
    await withVenueWriter(t.db, { kind: 'service', id: 'test' }, (tx) =>
      publishVenueStatusChanged(tx, VENUE_ID, 'Pitch 9', 'verified', 'possibly_closed', now),
    )
    await dispatchOutbox(t.db, { now })
  }

  test('a non-urgent update at night waits for the end of quiet hours (deferred, not dropped)', async () => {
    // Alice lost her browsers above; she subscribes again on a new one.
    await registerPushSubscription(
      t.db,
      { userId: alice },
      {
        endpoint: 'https://push.example.test/alice-laptop',
        keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
      },
    )
    const night = new Date('2027-03-01T16:30:00Z') // 23:30 local
    await venueEvent(night)
    // In-app is immediate.
    const ns = await t.raw
      .select()
      .from(notifications)
      .where(eq(notifications.messageKey, 'venueStatusChanged'))
    expect(ns.length).toBeGreaterThanOrEqual(2)
    expect((await run(new Date(night.getTime() + 5 * MIN))).sent).toBe(0)
    const morning = new Date('2027-03-02T00:00:00Z') // 07:00 local
    const r = await run(morning)
    // Alice and Bob: one push each (venue updates go to push by default, never SMS).
    expect(r.sent).toBe(2)
    expect(ch.sms.sent).toHaveLength(0)
    expect(ch.email.sent).toHaveLength(0)
    expect(ch.web_push.sent.map((m) => m.recipient.userId).sort()).toEqual([alice, bob].sort())
  })

  test('a channel switched off gets no delivery; quiet hours off means right after the digest window', async () => {
    await updateNotificationPreferences(
      t.db,
      { userId: alice },
      {
        channels: [{ category: 'venues', channel: 'web_push', enabled: false }],
        quietHours: null,
      },
    )
    await updateNotificationPreferences(t.db, { userId: bob }, { quietHours: null })
    const night = new Date('2027-03-03T16:30:00Z')
    await venueEvent(night)
    const pending = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.status, 'pending'))
    expect(pending.map((d) => d.recipientId)).toEqual([bob])
    expect(pending[0]!.notBefore.getTime()).toBe(night.getTime() + 2 * MIN)
  })

  test('the outbox row is gone once dispatched', async () => {
    expect(
      await t.raw
        .select({ n: sql<number>`count(*)::int` })
        .from(outboxPending)
        .where(sql`failed_at is null`),
    ).toEqual([{ n: 0 }])
  })
})

describe('isolation of the inbox written by the worker', () => {
  test('a club context sees only its own members’ notifications', async () => {
    await seedDelivery({ club: otherClubId, recipient: carol })
    const mine = await withClub(t.db, ctxOf(clubId, alice, 'admin'), (tx) =>
      tx.select({ clubId: notifications.clubId }).from(notifications),
    )
    expect(mine.every((n) => n.clubId === clubId)).toBe(true)
    // And a club cannot publish an event for the other club to receive.
    await expect(
      withClub(t.db, ctxOf(clubId, alice, 'admin'), (tx) =>
        publishEvent(tx, {
          code: 'obligation.overdue',
          params: {
            clubId: otherClubId,
            obligationId: uuidv7(),
            userId: carol,
            amount: 100_000,
            dueAt: at(0).toISOString(),
          },
          audienceClubIds: [otherClubId],
          subject: { type: 'obligation', id: uuidv7() },
          dedupeKey: `x:${uuidv7()}`,
          occurredAt: at(0),
        }),
      ),
    ).rejects.toThrow()
  })
})
