/**
 * The user-facing side on PGlite: preferences (defaults, partial updates,
 * optimistic concurrency, per-user RLS), push subscriptions (idempotent
 * register, unregister, per-user RLS), venue follows (club-owned, admin only)
 * and the paged inbox.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withUser } from '../src/db/client'
import { notifications } from '../src/db/schema'
import {
  listNotificationsPage,
  markAllNotificationsRead,
  markNotificationRead,
} from '../src/repositories'
import {
  DEFAULT_CHANNELS,
  followVenue,
  getNotificationPreferences,
  listVenueFollows,
  registerPushSubscription,
  unfollowVenue,
  findPushSubscription,
  unregisterPushSubscription,
  updateNotificationPreferences,
  monotonicUuidv7 as uuidv7,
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
let alice: string
let bob: string
let clubA: string
let clubB: string
const VENUE = '7d0c4bde-3f2a-4c55-9a51-444444444444'
const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }

beforeAll(async () => {
  t = await createTestDb()
  alice = await seedUser(t, 'Alice')
  bob = await seedUser(t, 'Bob')
  clubA = await seedClub(t, 'Alpha', alice)
  clubB = await seedClub(t, 'Beta', bob)
  await seedMember(t, clubA, bob)
  await seedVenue(t, VENUE)
})

afterAll(async () => {
  await t?.close()
})

describe('preferences', () => {
  test('defaults before anything is saved (version 0, quiet hours 22:00-07:00, digest on)', async () => {
    const p = await getNotificationPreferences(t.db, { userId: alice })
    expect(p.version).toBe(0)
    expect(p.quietHours).toEqual({ start: '22:00', end: '07:00' })
    expect(p.digest).toBe(true)
    // 5 categories x 4 channels, minus SMS for payments, venues and club (ADR 0030).
    expect(p.channels).toHaveLength(17)
    // Who never chose gets the app's push like the browser's (ADR 0082).
    for (const c of p.channels.filter((x) => x.channel === 'mobile_push'))
      expect(c.enabled).toBe(true)
    for (const c of p.channels) expect(c.enabled).toBe(DEFAULT_CHANNELS[c.category][c.channel])
  })

  test('an update changes only what it lists and bumps the version', async () => {
    const p1 = await updateNotificationPreferences(
      t.db,
      { userId: alice },
      {
        channels: [{ category: 'matches', channel: 'email', enabled: true }],
        version: 0,
      },
    )
    expect(p1.version).toBe(1)
    expect(p1.quietHours).toEqual({ start: '22:00', end: '07:00' }) // kept
    expect(
      p1.channels.find((c) => c.category === 'matches' && c.channel === 'email')!.enabled,
    ).toBe(true)
    const p2 = await updateNotificationPreferences(
      t.db,
      { userId: alice },
      {
        quietHours: { start: '23:30', end: '06:15' },
        digest: false,
        version: 1,
      },
    )
    expect(p2).toMatchObject({
      version: 2,
      digest: false,
      quietHours: { start: '23:30', end: '06:15' },
    })
    expect(
      p2.channels.find((c) => c.category === 'matches' && c.channel === 'email')!.enabled,
    ).toBe(true)
    const p3 = await updateNotificationPreferences(t.db, { userId: alice }, { quietHours: null })
    expect(p3.quietHours).toBeNull()
    expect(p3.version).toBe(3)
  })

  test('a stale version is refused; two writers with the same version: one wins', async () => {
    await expect(
      updateNotificationPreferences(t.db, { userId: alice }, { digest: true, version: 0 }),
    ).rejects.toMatchObject({ code: 'conflict', problemCode: 'preferences_version_conflict' })
    const { version } = await getNotificationPreferences(t.db, { userId: alice })
    const results = await Promise.allSettled([
      updateNotificationPreferences(t.db, { userId: alice }, { digest: true, version }),
      updateNotificationPreferences(t.db, { userId: alice }, { digest: false, version }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await getNotificationPreferences(t.db, { userId: alice })).version).toBe(version + 1)
  })

  test('first writes racing on a user with no row: one creates, both see consistent versions', async () => {
    const results = await Promise.allSettled([
      updateNotificationPreferences(t.db, { userId: bob }, { digest: false, version: 0 }),
      updateNotificationPreferences(t.db, { userId: bob }, { digest: true, version: 0 }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await getNotificationPreferences(t.db, { userId: bob })).version).toBe(1)
  })

  test('a user sees and changes only their own rows (RLS)', async () => {
    const rows = await withUser(t.db, { userId: bob }, (tx) =>
      tx.execute(
        sql`select user_id from notification_preferences union all select user_id from notification_settings`,
      ),
    )
    const ids = ((rows as unknown as { rows: { user_id: string }[] }).rows ?? []).map(
      (r) => r.user_id,
    )
    expect(ids.every((id) => id === bob)).toBe(true)
    const before = (await getNotificationPreferences(t.db, { userId: alice })).digest
    await withUser(t.db, { userId: bob }, (tx) =>
      tx.execute(
        sql`update notification_settings set digest = ${!before} where user_id = ${alice}`,
      ),
    )
    expect((await getNotificationPreferences(t.db, { userId: alice })).digest).toBe(before)
  })
})

describe('push subscriptions', () => {
  test('registering is idempotent per endpoint; keys are refreshed', async () => {
    const endpoint = 'https://push.example.test/sub/1'
    const a = await registerPushSubscription(t.db, { userId: alice }, { endpoint, keys })
    expect(a.created).toBe(true)
    const b = await registerPushSubscription(
      t.db,
      { userId: alice },
      {
        endpoint,
        keys: { ...keys, auth: 'C'.repeat(22) },
        expirationTime: Date.UTC(2027, 0, 1),
      },
    )
    expect(b).toMatchObject({ id: a.id, created: false })
    const [row] = (
      await t.raw.execute(sql`select auth, expires_at from push_subscriptions where id = ${a.id}`)
    ).rows as {
      auth: string
      expires_at: Date
    }[]
    expect(row!.auth).toBe('C'.repeat(22))
  })

  test('another user registering the same endpoint gets their own row', async () => {
    const endpoint = 'https://push.example.test/sub/shared'
    const a = await registerPushSubscription(t.db, { userId: alice }, { endpoint, keys })
    const b = await registerPushSubscription(t.db, { userId: bob }, { endpoint, keys })
    expect(b.id).not.toBe(a.id)
    expect(b.created).toBe(true)
    // Each finds only their own registration of that browser.
    expect(await findPushSubscription(t.db, { userId: alice }, endpoint)).toBe(a.id)
    expect(await findPushSubscription(t.db, { userId: bob }, endpoint)).toBe(b.id)
    await unregisterPushSubscription(t.db, { userId: alice }, a.id)
    expect(await findPushSubscription(t.db, { userId: alice }, endpoint)).toBeNull()
    expect(await findPushSubscription(t.db, { userId: bob }, endpoint)).toBe(b.id)
  })

  test('unregister: own only; someone else’s or unknown is not found; malformed is not found', async () => {
    const mine = await registerPushSubscription(
      t.db,
      { userId: bob },
      {
        endpoint: 'https://push.example.test/sub/bob',
        keys,
      },
    )
    await expect(
      unregisterPushSubscription(t.db, { userId: alice }, mine.id),
    ).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(unregisterPushSubscription(t.db, { userId: bob }, 'nope')).rejects.toMatchObject({
      code: 'not_found',
    })
    await unregisterPushSubscription(t.db, { userId: bob }, mine.id)
    await expect(unregisterPushSubscription(t.db, { userId: bob }, mine.id)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  test('invalid subscriptions are refused by the contract', async () => {
    await expect(
      registerPushSubscription(t.db, { userId: bob }, { endpoint: 'http://insecure.test/x', keys }),
    ).rejects.toThrow()
    await expect(
      registerPushSubscription(
        t.db,
        { userId: bob },
        {
          endpoint: 'https://push.example.test/x',
          keys: { p256dh: 'short', auth: 'x' },
        },
      ),
    ).rejects.toThrow()
  })
})

describe('venue follows', () => {
  test('admins follow and unfollow; members may not; follows are per club', async () => {
    const adminA = ctxOf(clubA, alice, 'admin')
    const memberA = ctxOf(clubA, bob, 'member')
    await expect(followVenue(t.db, memberA, VENUE)).rejects.toMatchObject({ code: 'forbidden' })
    const f1 = await followVenue(t.db, adminA, VENUE)
    const f2 = await followVenue(t.db, adminA, VENUE)
    expect(f2).toEqual(f1)
    expect(await listVenueFollows(t.db, memberA)).toEqual([f1])
    expect(await listVenueFollows(t.db, ctxOf(clubB, bob, 'admin'))).toEqual([])
    await expect(followVenue(t.db, adminA, uuidv7())).rejects.toMatchObject({ code: 'not_found' })
    await expect(followVenue(t.db, adminA, 'x')).rejects.toMatchObject({ code: 'not_found' })
    // Club B cannot remove club A's follow.
    await expect(unfollowVenue(t.db, ctxOf(clubB, bob, 'admin'), VENUE)).rejects.toMatchObject({
      problemCode: 'not_following',
    })
    await expect(unfollowVenue(t.db, memberA, VENUE)).rejects.toMatchObject({ code: 'forbidden' })
    await unfollowVenue(t.db, adminA, VENUE)
    expect(await listVenueFollows(t.db, adminA)).toEqual([])
  })
})

describe('inbox', () => {
  test('pages newest first with a cursor; unread count; read is idempotent', async () => {
    const base = Date.UTC(2027, 2, 1)
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const id = uuidv7(base + i * 1000)
      ids.push(id)
      await t.raw.insert(notifications).values({
        id,
        clubId: clubA,
        recipientId: bob,
        messageKey: 'matchAccepted',
        params: { n: i },
        category: 'matches',
        createdAt: new Date(base + (i < 2 ? 0 : i) * 1000), // two share a timestamp
      })
    }
    const ctx = ctxOf(clubA, bob, 'member')
    const p1 = await listNotificationsPage(t.db, ctx, { limit: 2 })
    const p2 = await listNotificationsPage(t.db, ctx, { limit: 2, cursor: p1.nextCursor! })
    const p3 = await listNotificationsPage(t.db, ctx, { limit: 2, cursor: p2.nextCursor! })
    const seen = [...p1.items, ...p2.items, ...p3.items].map((n) => n.id)
    expect(seen).toEqual([...ids].reverse())
    expect(p3.nextCursor).toBeNull()
    expect(p1.unread).toBe(5)
    expect(p1.items[0]!.category).toBe('matches')

    await markNotificationRead(t.db, ctx, ids[0]!)
    const [first] = (
      await t.raw.execute(sql`select read_at from notifications where id = ${ids[0]!}`)
    ).rows as {
      read_at: Date
    }[]
    await markNotificationRead(t.db, ctx, ids[0]!)
    const [again] = (
      await t.raw.execute(sql`select read_at from notifications where id = ${ids[0]!}`)
    ).rows as {
      read_at: Date
    }[]
    expect(again!.read_at).toEqual(first!.read_at)
    const unread = await listNotificationsPage(t.db, ctx, { unreadOnly: true, limit: 100 })
    expect(unread.items).toHaveLength(4)
    expect(await markAllNotificationsRead(t.db, ctx)).toBe(4)
    expect(await markAllNotificationsRead(t.db, ctx)).toBe(0)
  })

  test('a cursor that was not made by us is a validation error', async () => {
    await expect(
      listNotificationsPage(t.db, ctxOf(clubA, bob), { cursor: 'not-a-cursor' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })
})
