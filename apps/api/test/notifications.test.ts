import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  MarkAllReadResponse,
  MyNotificationPage,
  NotificationPage,
  NotificationPreferences,
  Problem,
  PushSubscriptionView,
  VapidKeyResponse,
  VenueFollowList,
  VenueFollowView,
  notificationRoutes,
} from '@scm/contract'
import { schema, uuidv7, venueSchema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'

/*
 * The notifications API end to end on PGlite (real migrations and RLS). A fake
 * authenticator maps "Bearer user:<id>" to that user.
 */

let db: Database
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
let app: ReturnType<typeof createApp>

type Club = { id: string; admin: string; member: string }
let alpha: Club
let beta: Club
const VENUE = '7d0c4bde-3f2a-4c55-9a51-666666666666'
const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }
const VAPID = 'BPublicKeyForTestsOnly'

async function seedClub(name: string): Promise<Club> {
  const [admin, member] = await db
    .insert(schema.users)
    .values([
      { name: `${name} admin`, email: `${name}.admin@example.test` },
      { name: `${name} member`, email: `${name}.member@example.test` },
    ])
    .returning({ id: schema.users.id })
  const [club] = await db
    .insert(schema.clubs)
    .values({
      name: `${name} FC`,
      sport: 'football',
      inviteCode: `INV${name.toUpperCase()}`,
      createdBy: admin!.id,
    })
    .returning({ id: schema.clubs.id })
  await db.insert(schema.clubMembers).values([
    { clubId: club!.id, userId: admin!.id, role: 'admin', status: 'active' },
    { clubId: club!.id, userId: member!.id, role: 'member', status: 'active' },
  ])
  return { id: club!.id, admin: admin!.id, member: member!.id }
}

async function seedNotification(clubId: string, recipientId: string, at: number) {
  const id = uuidv7(at)
  await db.insert(schema.notifications).values({
    id,
    clubId,
    recipientId,
    messageKey: 'matchAccepted',
    params: { opponent: 'Beta FC', venue: 'Pitch 7' },
    category: 'matches',
    createdAt: new Date(at),
  })
  return id
}

function call(method: string, path: string, user?: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(await res.json())
  expect(p.code).toBe(code)
  return p
}

const inbox = (c: Club) => `/v1/clubs/${c.id}/notifications`

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  alpha = await seedClub('alpha')
  beta = await seedClub('beta')
  await db.insert(venueSchema.venues).values({ id: VENUE, slug: 'pitch-7', displayName: 'Pitch 7' })
  app = createApp({ db, auth, vapidPublicKey: VAPID })
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

/** A concrete path for a route, with fresh ids for its parameters. */
const pathOf = (path: string) => path.replace(/\{(\w+)\}/g, () => uuidv7())

describe('auth', () => {
  test.each(
    Object.values(notificationRoutes)
      .filter((r) => r.auth === 'user')
      .map((r) => [r.operationId, r.method, r.path] as const),
  )('%s without or with a bad token: 401 unauthenticated', async (_id, method, path) => {
    const body = method === 'get' || method === 'delete' ? undefined : {}
    await problem(
      await call(method.toUpperCase(), pathOf(path), undefined, body),
      401,
      'unauthenticated',
    )
    const bad = await app.request(pathOf(path), {
      method: method.toUpperCase(),
      headers: { authorization: 'Basic nope' },
    })
    await problem(bad, 401, 'unauthenticated')
  })

  test('the VAPID key is public; null when web push is not configured', async () => {
    const res = await call('GET', '/v1/push/vapid-public-key')
    expect(res.status).toBe(200)
    expect(VapidKeyResponse.parse(await res.json())).toEqual({ publicKey: VAPID })
    const bare = createApp({ db, auth })
    const none = await bare.request('/v1/push/vapid-public-key')
    expect(await none.json()).toEqual({ publicKey: null })
  })
})

describe('inbox', () => {
  test('pages newest first with the unread count; only the caller’s own rows', async () => {
    const base = Date.UTC(2027, 5, 1)
    const ids = []
    for (let i = 0; i < 3; i++) ids.push(await seedNotification(alpha.id, alpha.member, base + i))
    await seedNotification(alpha.id, alpha.admin, base + 10)
    const r1 = await call('GET', `${inbox(alpha)}?limit=2`, alpha.member)
    expect(r1.status).toBe(200)
    const p1 = NotificationPage.parse(await r1.json())
    expect(p1.unread).toBe(3)
    expect(p1.items.map((n) => n.id)).toEqual([ids[2], ids[1]])
    expect(p1.items[0]).toMatchObject({
      messageKey: 'matchAccepted',
      category: 'matches',
      readAt: null,
    })
    const r2 = await call('GET', `${inbox(alpha)}?limit=2&cursor=${p1.nextCursor}`, alpha.member)
    const p2 = NotificationPage.parse(await r2.json())
    expect(p2.items.map((n) => n.id)).toEqual([ids[0]])
    expect(p2.nextCursor).toBeNull()
  })

  test('read one (idempotent), read all (count), unread only', async () => {
    const page = NotificationPage.parse(
      await (await call('GET', inbox(alpha), alpha.member)).json(),
    )
    const first = page.items[0]!.id
    const read = await call('POST', `${inbox(alpha)}/${first}/read`, alpha.member)
    expect(read.status).toBe(204)
    expect((await call('POST', `${inbox(alpha)}/${first}/read`, alpha.member)).status).toBe(204)
    const unread = NotificationPage.parse(
      await (await call('GET', `${inbox(alpha)}?unreadOnly=true`, alpha.member)).json(),
    )
    expect(unread.items.map((n) => n.id)).not.toContain(first)
    const all = await call('POST', `${inbox(alpha)}/read-all`, alpha.member)
    expect(MarkAllReadResponse.parse(await all.json())).toEqual({ updated: unread.items.length })
    const again = await call('POST', `${inbox(alpha)}/read-all`, alpha.member)
    expect(await again.json()).toEqual({ updated: 0 })
  })

  test('someone else’s notification, another club or a non-member: 404', async () => {
    const adminsOwn = await seedNotification(alpha.id, alpha.admin, Date.UTC(2027, 5, 2))
    await problem(
      await call('POST', `${inbox(alpha)}/${adminsOwn}/read`, alpha.member),
      404,
      'not_found',
    )
    await problem(await call('GET', inbox(alpha), beta.admin), 404, 'not_found')
    await problem(await call('POST', `${inbox(alpha)}/read-all`, beta.member), 404, 'not_found')
    // Club B's member aimed at club A's notification through club B's path.
    await problem(
      await call('POST', `${inbox(beta)}/${adminsOwn}/read`, beta.admin),
      404,
      'not_found',
    )
  })

  test('validation: limit out of range, malformed or foreign cursor, bad ids', async () => {
    await problem(
      await call('GET', `${inbox(alpha)}?limit=0`, alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', `${inbox(alpha)}?limit=101`, alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', `${inbox(alpha)}?cursor=not%20base64`, alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', `${inbox(alpha)}?cursor=Zm9v`, alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', `${inbox(alpha)}?unreadOnly=yes`, alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', '/v1/clubs/nope/notifications', alpha.member),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', `${inbox(alpha)}/nope/read`, alpha.member),
      400,
      'validation_failed',
    )
  })
})

describe('the whole inbox', () => {
  const mine = '/v1/me/notifications'
  const GAME = '77777777-7777-4777-8777-777777777777'
  let solo: string

  beforeAll(async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ name: 'Solo', email: 'solo@example.test' })
      .returning({ id: schema.users.id })
    solo = u!.id
    for (const recipientId of [solo, beta.member]) {
      await db.insert(schema.notifications).values({
        id: uuidv7(),
        clubId: null,
        recipientId,
        messageKey: 'gameStartingSoon',
        params: { gameId: GAME, venue: 'Hall 3', startsAt: '2027-07-01T11:00:00.000Z' },
        category: 'reminders',
        createdAt: new Date(Date.UTC(2027, 6, 1)),
      })
    }
    await seedNotification(beta.id, beta.member, Date.UTC(2027, 6, 2))
  })
  const page = async (user: string, query = '') => {
    const res = await call('GET', `${mine}${query}`, user)
    expect(res.status).toBe(200)
    return MyNotificationPage.parse(await res.json())
  }

  test('without a club: list, receipt, read, by the id of the row', async () => {
    const p = await page(solo)
    expect(p).toMatchObject({ unread: 1, nextCursor: null })
    const [n] = p.items
    expect(n).toMatchObject({ clubId: null, gameId: GAME, messageKey: 'gameStartingSoon' })
    expect((await call('POST', `${mine}/${n!.id}/receipt`, solo)).status).toBe(204)
    expect((await page(solo)).unread).toBe(1)
    for (let i = 0; i < 2; i++)
      expect((await call('POST', `${mine}/${n!.id}/read`, solo)).status).toBe(204)
    expect((await page(solo)).unread).toBe(0)
    expect((await page(solo, '?unreadOnly=true')).items).toEqual([])
  })

  test('with a club: both kinds in one list, newest first, in pages; read all', async () => {
    const p1 = await page(beta.member, '?limit=1')
    expect(p1.items).toMatchObject([{ clubId: beta.id, gameId: null }])
    const p2 = await page(beta.member, `?limit=1&cursor=${p1.nextCursor}`)
    expect(p2.items).toMatchObject([{ clubId: null, gameId: GAME }])
    const all = await call('POST', `${mine}/read-all`, beta.member)
    expect(await all.json()).toEqual({ updated: 2 })
    expect((await page(beta.member)).unread).toBe(0)
    // The club's list keeps its shape: no clubId, no gameId.
    const res = await call('GET', inbox(beta), beta.member)
    const club = (await res.json()) as { items: object[] }
    expect(club.items[0]).not.toHaveProperty('clubId')
    expect(club.items[0]).not.toHaveProperty('gameId')
  })

  test('somebody else’s: 404 and unchanged; bad ids and queries: 400', async () => {
    const theirs = await seedNotification(alpha.id, alpha.admin, Date.UTC(2027, 6, 3))
    for (const user of [solo, alpha.member, beta.admin])
      for (const action of ['read', 'receipt'])
        await problem(await call('POST', `${mine}/${theirs}/${action}`, user), 404, 'not_found')
    expect((await page(alpha.admin)).items[0]).toMatchObject({ id: theirs, readAt: null })
    await problem(await call('POST', `${mine}/nope/read`, solo), 400, 'validation_failed')
    await problem(await call('GET', `${mine}?limit=101`, solo), 400, 'validation_failed')
    await problem(await call('GET', `${mine}?cursor=Zm9v`, solo), 400, 'validation_failed')
  })
})

describe('preferences', () => {
  const path = '/v1/me/notification-preferences'

  test('defaults, an update, and a stale version replayed: 409', async () => {
    const r0 = await call('GET', path, beta.member)
    expect(r0.status).toBe(200)
    const p0 = NotificationPreferences.parse(await r0.json())
    expect(p0).toMatchObject({
      version: 0,
      digest: true,
      quietHours: { start: '22:00', end: '07:00' },
    })
    const change = {
      channels: [{ category: 'venues', channel: 'email', enabled: true }],
      quietHours: { start: '23:00', end: '06:00' },
      version: 0,
    }
    const r1 = await call('PUT', path, beta.member, change)
    expect(r1.status).toBe(200)
    const p1 = NotificationPreferences.parse(await r1.json())
    expect(p1.version).toBe(1)
    expect(p1.channels).toContainEqual({ category: 'venues', channel: 'email', enabled: true })
    await problem(await call('PUT', path, beta.member, change), 409, 'preferences_version_conflict')
    // Without a version the write is last-writer-wins.
    const r2 = await call('PUT', path, beta.member, { quietHours: null })
    expect(NotificationPreferences.parse(await r2.json())).toMatchObject({
      version: 2,
      quietHours: null,
    })
  })

  test('each user sees only their own preferences', async () => {
    const other = NotificationPreferences.parse(await (await call('GET', path, beta.admin)).json())
    expect(other.version).toBe(0)
  })

  test('validation: equal quiet hours, unknown channel, bad time, not JSON', async () => {
    await problem(
      await call('PUT', path, beta.member, { quietHours: { start: '22:00', end: '22:00' } }),
      400,
      'validation_failed',
    )
    await problem(
      await call('PUT', path, beta.member, {
        channels: [{ category: 'matches', channel: 'in_app', enabled: false }],
      }),
      400,
      'validation_failed',
    )
    await problem(
      await call('PUT', path, beta.member, { quietHours: { start: '24:00', end: '06:00' } }),
      400,
      'validation_failed',
    )
    await problem(await call('PUT', path, beta.member, '{nope'), 400, 'bad_request')
  })
})

describe('push subscriptions', () => {
  const path = '/v1/me/push-subscriptions'
  const sub = { endpoint: 'https://push.example.test/sub/api', keys }

  test('register: 201, the same subscription again: 200 with the same id', async () => {
    const r1 = await call('POST', path, alpha.member, sub)
    expect(r1.status).toBe(201)
    const v1 = PushSubscriptionView.parse(await r1.json())
    const r2 = await call('POST', path, alpha.member, sub)
    expect(r2.status).toBe(200)
    expect(PushSubscriptionView.parse(await r2.json()).id).toBe(v1.id)
  })

  test('unregister: only your own; twice is 404', async () => {
    const v = PushSubscriptionView.parse(
      await (
        await call('POST', path, alpha.admin, { ...sub, endpoint: 'https://push.example.test/a' })
      ).json(),
    )
    await problem(await call('DELETE', `${path}/${v.id}`, alpha.member), 404, 'not_found')
    expect((await call('DELETE', `${path}/${v.id}`, alpha.admin)).status).toBe(204)
    await problem(await call('DELETE', `${path}/${v.id}`, alpha.admin), 404, 'not_found')
    await problem(await call('DELETE', `${path}/nope`, alpha.admin), 400, 'validation_failed')
  })

  test('validation: http endpoint, short keys, missing keys, not JSON', async () => {
    for (const bad of [
      { ...sub, endpoint: 'http://push.example.test/x' },
      { ...sub, keys: { p256dh: 'short', auth: 'x' } },
      { endpoint: sub.endpoint },
    ]) {
      await problem(await call('POST', path, alpha.member, bad), 400, 'validation_failed')
    }
    await problem(await call('POST', path, alpha.member, 'nope'), 400, 'bad_request')
  })
})

describe('venue follows', () => {
  const follows = (c: Club) => `/v1/clubs/${c.id}/venue-follows`

  test('an admin follows (idempotent) and unfollows; the list is per club', async () => {
    const r1 = await call('PUT', `${follows(alpha)}/${VENUE}`, alpha.admin)
    expect(r1.status).toBe(200)
    const f1 = VenueFollowView.parse(await r1.json())
    const r2 = await call('PUT', `${follows(alpha)}/${VENUE}`, alpha.admin)
    expect(VenueFollowView.parse(await r2.json())).toEqual(f1)
    const list = VenueFollowList.parse(
      await (await call('GET', follows(alpha), alpha.member)).json(),
    )
    expect(list.items).toEqual([f1])
    const other = VenueFollowList.parse(
      await (await call('GET', follows(beta), beta.member)).json(),
    )
    expect(other.items).toEqual([])
    expect((await call('DELETE', `${follows(alpha)}/${VENUE}`, alpha.admin)).status).toBe(204)
    await problem(
      await call('DELETE', `${follows(alpha)}/${VENUE}`, alpha.admin),
      404,
      'not_following',
    )
  })

  test('members may not change follows: 403; unknown venue: 404; another club: 404', async () => {
    await problem(await call('PUT', `${follows(alpha)}/${VENUE}`, alpha.member), 403, 'forbidden')
    await problem(
      await call('DELETE', `${follows(alpha)}/${VENUE}`, alpha.member),
      403,
      'forbidden',
    )
    await problem(await call('PUT', `${follows(alpha)}/${uuidv7()}`, alpha.admin), 404, 'not_found')
    await problem(await call('PUT', `${follows(alpha)}/${VENUE}`, beta.admin), 404, 'not_found')
    await problem(await call('GET', follows(alpha), beta.admin), 404, 'not_found')
    await problem(
      await call('PUT', `${follows(alpha)}/nope`, alpha.admin),
      400,
      'validation_failed',
    )
  })
})
