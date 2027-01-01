/**
 * Devices of the mobile app on PGlite (ADR 0082): registering, a phone that changes hands, the cap,
 * expiry, row security, sending through the queue, and a waitlist offer at night to somebody
 * without a club, from the game to the phone.
 */
import { generateKeyPairSync } from 'node:crypto'
import type { DeviceInput } from '@scm/contract'
import { asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { deleteOwnAccount } from '../src/account'
import { withClub, withUser } from '../src/db/client'
import { mobileDevices, notificationDeliveries } from '../src/db/notification-schema'
import { notifications } from '../src/db/schema'
import { createGame, joinGame, leaveGame } from '../src/games/repository'
import {
  deliverDue,
  dispatchOutbox,
  expireDevices,
  fakeChannels,
  fcmClient,
  MAX_DEVICES_PER_USER,
  mobilePushChannel,
  monotonicUuidv7 as uuidv7,
  PushNotConfiguredError,
  registerDevice,
  sendDeviceTestPush,
  unregisterDevice,
  withNotifier,
  type FcmMessage,
  type FetchLike,
} from '../src/notifications'
import { withPlayerStats } from '../src/player-card/repository/tx'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let alice: string
let bob: string
let clubId: string
const T0 = new Date('2027-03-01T03:00:00Z')
const DAY = 86_400_000
const at = (days: number) => new Date(T0.getTime() + days * DAY)
const phone = (name: string, over: Partial<DeviceInput> = {}): DeviceInput => ({
  platform: 'android',
  token: `${name}:${'t'.repeat(40)}`,
  locale: 'vi',
  ...over,
})
const of = (userId: string) =>
  t.raw
    .select()
    .from(mobileDevices)
    .where(eq(mobileDevices.userId, userId))
    .orderBy(asc(mobileDevices.createdAt))

/** FCM that answers by token: `gone` is unregistered, `busy` is unavailable. */
function fcm() {
  const sent: FcmMessage[] = []
  const fetch: FetchLike = async (url, init) => {
    const answer = (status: number, body: unknown) => ({
      status,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    })
    if (url.includes('oauth2')) return answer(200, { access_token: 'a', expires_in: 3600 })
    const { message } = JSON.parse(init.body as string) as { message: FcmMessage }
    sent.push(message)
    if (message.token.startsWith('gone'))
      return answer(404, { error: { message: '', details: [{ errorCode: 'UNREGISTERED' }] } })
    if (message.token.startsWith('busy')) return answer(503, {})
    return answer(200, { name: 'projects/p/messages/1' })
  }
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const client = fcmClient({
    serviceAccountJson: JSON.stringify({
      project_id: 'p',
      client_email: 'push@p.iam',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
    fetch,
  })
  return { client, sent }
}

beforeAll(async () => {
  t = await createTestDb()
  alice = await seedUser(t, 'Alice')
  bob = await seedUser(t, 'Bob')
  clubId = await seedClub(t, 'Phones FC', alice)
})
afterAll(async () => {
  await t?.close()
})

describe('registering', () => {
  test('the same token again is the same device, seen later and in the new language', async () => {
    const a = await registerDevice(t.db, { userId: alice }, phone('first'), at(0))
    expect(a).toEqual({
      id: expect.any(String),
      platform: 'android',
      locale: 'vi',
      createdAt: at(0).toISOString(),
      created: true,
    })
    const again = await registerDevice(
      t.db,
      { userId: alice },
      phone('first', { locale: 'en' }),
      at(3),
    )
    expect(again).toEqual({ ...a, locale: 'en', created: false })
    const [row] = await of(alice)
    expect(row).toMatchObject({ id: a.id, locale: 'en', createdAt: at(0), lastSeenAt: at(3) })
  })

  test('a token somebody else registered moves to the caller, and is no longer the other’s', async () => {
    const before = await registerDevice(t.db, { userId: alice }, phone('shared'), at(0))
    await t.raw
      .update(mobileDevices)
      .set({ lastSuccessAt: at(1) })
      .where(eq(mobileDevices.id, before.id))
    const after = await registerDevice(t.db, { userId: bob }, phone('shared'), at(2))
    expect(after.created).toBe(true)
    expect(after.id).not.toBe(before.id)
    expect(await of(bob)).toMatchObject([
      { id: after.id, createdAt: at(2), lastSeenAt: at(2), lastSuccessAt: null },
    ])
    expect((await of(alice)).map((d) => d.token)).toEqual([phone('first').token])
    for (const id of [before.id, after.id])
      await expect(unregisterDevice(t.db, { userId: alice }, id)).rejects.toMatchObject({
        code: 'not_found',
      })
    await unregisterDevice(t.db, { userId: bob }, after.id)
    expect(await of(bob)).toEqual([])
  })

  test('two people registering one phone at the same moment: one row, one owner', async () => {
    await Promise.all(
      [alice, bob].map((userId) => registerDevice(t.db, { userId }, phone('race'), at(4))),
    )
    const rows = await t.raw
      .select()
      .from(mobileDevices)
      .where(eq(mobileDevices.token, phone('race').token))
    expect(rows).toHaveLength(1)
    await t.raw.delete(mobileDevices).where(eq(mobileDevices.id, rows[0]!.id))
  })

  test('over the cap the device unused longest is forgotten, never the new one', async () => {
    const carol = await seedUser(t, 'Carol')
    for (let i = 0; i < MAX_DEVICES_PER_USER; i++)
      await registerDevice(t.db, { userId: carol }, phone(`carol-${i}`), at(10 + i))
    // The first one is used again, so the second is now the oldest. The new one has an old clock.
    await registerDevice(t.db, { userId: carol }, phone('carol-0'), at(40))
    await registerDevice(t.db, { userId: carol }, phone('carol-new'), at(1))
    const tokens = (await of(carol)).map((d) => d.token.split(':')[0])
    expect(tokens).toHaveLength(MAX_DEVICES_PER_USER)
    expect(tokens).toContain('carol-new')
    expect(tokens).toContain('carol-0')
    expect(tokens).not.toContain('carol-1')
    expect(await of(alice)).toHaveLength(1)
  })

  test('a failure does not carry the token', async () => {
    const nobody = '99999999-9999-4999-8999-999999999999'
    const e = await registerDevice(t.db, { userId: nobody }, phone('secret')).catch((x: Error) => x)
    expect(e).toBeInstanceOf(Error)
    const text = `${String(e)} ${JSON.stringify(e, Object.getOwnPropertyNames(e))}`
    expect(text).toContain('23503')
    expect(text).not.toContain(phone('secret').token)
  })
})

describe('row security', () => {
  const ids = (r: unknown) => ((r as { rows?: { id: string }[] }).rows ?? r) as { id: string }[]

  test('a person reads, changes and deletes only their own devices', async () => {
    await withUser(t.db, { userId: bob }, async (tx) => {
      expect(ids(await tx.execute(sql`select id from mobile_devices`))).toEqual([])
      await tx.execute(sql`update mobile_devices set locale = 'vi'`)
      await tx.execute(sql`delete from mobile_devices`)
    })
    expect(await of(alice)).toMatchObject([{ locale: 'en' }])
    await expect(
      withUser(t.db, { userId: bob }, (tx) =>
        tx.execute(
          sql`insert into mobile_devices (id, user_id, platform, token, locale) values (${uuidv7()}, ${alice}, 'android', ${'x'.repeat(30)}, 'vi')`,
        ),
      ),
    ).rejects.toThrow()
  })

  test('a club’s admin sees no devices of members; the export role never sees a token', async () => {
    const admin = ctxOf(clubId, bob, 'admin')
    const seen = await withClub(t.db, admin, (tx) => tx.execute(sql`select id from mobile_devices`))
    expect(ids(seen)).toEqual([])
    await expect(
      withPlayerStats(t.db, (tx) => tx.execute(sql`select token from mobile_devices`)),
    ).rejects.toThrow()
    await expect(
      withNotifier(t.db, (tx) => tx.execute(sql`update mobile_devices set user_id = ${bob}`)),
    ).rejects.toThrow()
  })
})

describe('sending', () => {
  async function queue(userId: string) {
    const nid = uuidv7()
    const id = uuidv7()
    await t.raw.insert(notifications).values({
      id: nid,
      clubId,
      recipientId: userId,
      messageKey: 'matchAccepted',
      params: { opponent: 'Guest FC', venue: 'Pitch 7', startsAt: at(5).toISOString() },
      category: 'matches',
    })
    await t.raw.insert(notificationDeliveries).values({
      id,
      clubId,
      notificationId: nid,
      recipientId: userId,
      channel: 'mobile_push',
      category: 'matches',
      notBefore: T0,
      nextAttemptAt: T0,
    })
    return id
  }
  const status = async (id: string) =>
    (await t.raw.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]!

  test('every phone gets it, a gone one is deleted, and an outage is tried again', async () => {
    const dan = await seedUser(t, 'Dan')
    await registerDevice(t.db, { userId: dan }, phone('dan'), at(0))
    await registerDevice(t.db, { userId: dan }, phone('gone'), at(0))
    const { client, sent } = fcm()
    const channels = { ...fakeChannels(), mobile_push: mobilePushChannel(client, () => T0) }
    const id = await queue(dan)
    expect(await deliverDue(t.db, { channels, now: () => T0 })).toMatchObject({ sent: 1 })
    expect(sent.map((m) => m.token).sort()).toEqual([phone('dan').token, phone('gone').token])
    expect(await status(id)).toMatchObject({ status: 'sent' })
    expect(await of(dan)).toMatchObject([{ token: phone('dan').token, lastSuccessAt: T0 }])

    await t.raw.delete(mobileDevices).where(eq(mobileDevices.userId, dan))
    await registerDevice(t.db, { userId: dan }, phone('busy'), at(0))
    const second = await queue(dan)
    expect(await deliverDue(t.db, { channels, now: () => T0 })).toMatchObject({ retried: 1 })
    expect(await status(second)).toMatchObject({
      status: 'pending',
      lastErrorCode: 'provider_unavailable',
    })
    expect(await of(dan)).toHaveLength(1)
    await t.raw.delete(notificationDeliveries).where(eq(notificationDeliveries.id, second))
  })

  test('the test push: nothing registered, only an iPhone, and a phone that is gone', async () => {
    const eve = { userId: await seedUser(t, 'Eve') }
    const { client, sent } = fcm()
    await expect(sendDeviceTestPush(t.db, eve, client)).rejects.toMatchObject({
      problemCode: 'no_push_subscription',
    })
    await registerDevice(t.db, eve, phone('iphone', { platform: 'ios' }), at(0))
    await expect(sendDeviceTestPush(t.db, eve, client)).rejects.toBeInstanceOf(
      PushNotConfiguredError,
    )
    expect(sent).toEqual([])
    await registerDevice(t.db, eve, phone('eve', { locale: 'en' }), at(0))
    await registerDevice(t.db, eve, phone('gone'), at(0))
    expect(await sendDeviceTestPush(t.db, eve, client, at(1))).toEqual({
      devices: 3,
      delivered: 1,
      removed: 1,
    })
    expect(sent.find((m) => m.token.startsWith('eve'))!.notification.title).toBe(
      'Test notification',
    )
    expect((await of(eve.userId)).map((d) => d.lastSuccessAt)).toEqual([null, at(1)])
    await expect(sendDeviceTestPush(t.db, eve, fcmClient({}))).rejects.toBeInstanceOf(
      PushNotConfiguredError,
    )
  })
})

test('a waitlist offer at night reaches the phone of somebody without a club, until confirmBy', async () => {
  // 23:30 in Ho Chi Minh City, in everybody's quiet hours.
  const night = new Date('2027-05-01T16:30:00Z')
  const hour = (h: number) => new Date(night.getTime() + h * 3_600_000).toISOString()
  const [host, player, waiting] = [
    await seedUser(t, 'Host'),
    await seedUser(t, 'Player'),
    await seedUser(t, 'Waiting'),
  ]
  const game = await createGame(
    t.db,
    { userId: host },
    {
      sport: 'badminton',
      format: 'open_session',
      venueName: 'Hall 3',
      venueLocation: { lat: 10.78, lng: 106.7 },
      startsAt: hour(40),
      endsAt: hour(42),
      capacity: 2,
      pricePerPerson: 0,
    },
    night,
  )
  await joinGame(t.db, { userId: player }, game.id, {}, night)
  await joinGame(t.db, { userId: bob }, game.id, {}, night)
  await joinGame(t.db, { userId: waiting }, game.id, {}, night)
  await registerDevice(t.db, { userId: waiting }, phone('waiting', { locale: 'en' }), night)
  await registerDevice(t.db, { userId: player }, phone('iphone-2', { platform: 'ios' }), night)
  await leaveGame(t.db, { userId: player }, game.id, night)
  await dispatchOutbox(t.db, { now: night })

  const { client, sent } = fcm()
  const channels = { ...fakeChannels(), mobile_push: mobilePushChannel(client, () => night) }
  await deliverDue(t.db, { channels, now: () => night, limit: 200 })
  const [offer] = sent.filter((m) => m.token === phone('waiting').token)
  expect(offer!.data).toMatchObject({ type: 'gameWaitlistMovedUp', gameId: game.id })
  expect(offer!.data).not.toHaveProperty('clubId')
  const [d] = await t.raw
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.recipientId, waiting))
  expect(d).toMatchObject({ channel: 'mobile_push', status: 'sent', clubId: null, sentAt: night })
  const left = (d!.expiresAt!.getTime() - night.getTime()) / 1000
  expect(offer!.android.ttl).toBe(`${left}s`)
  // An iPhone is not an address a push can be sent to yet: no delivery is planned for it.
  const planned = await t.raw
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.recipientId, player))
  expect(planned.filter((x) => x.channel === 'mobile_push')).toEqual([])
})

test('devices not seen for 60 days are deleted, the others stay', async () => {
  const fay = await seedUser(t, 'Fay')
  await registerDevice(t.db, { userId: fay }, phone('fay-old'), at(100))
  await registerDevice(t.db, { userId: fay }, phone('fay-used'), at(101))
  await expireDevices(t.db, at(160.5))
  expect((await of(fay)).map((d) => d.token)).toEqual([phone('fay-used').token])
})

test('deleting the account deletes its devices', async () => {
  const gus = await seedUser(t, 'Gus')
  await registerDevice(t.db, { userId: gus }, phone('gus'), T0)
  await deleteOwnAccount(t.db, { userId: gus }, T0)
  expect(
    await t.raw
      .select()
      .from(mobileDevices)
      .where(eq(mobileDevices.token, phone('gus').token)),
  ).toEqual([])
})
