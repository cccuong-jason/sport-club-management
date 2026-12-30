import { beforeAll, describe, expect, test } from 'vitest'
import {
  GamePinResponse,
  GameView,
  MyGameList,
  OpenFeedResponse,
  OrganiserPaymentAccountView,
  Problem,
  PublicGameResponse,
  WebhookKeyIssued,
  buildOpenApiDocument,
  gameRoutes,
  type MatchPostInput,
} from '@scm/contract'
import { createMatchPost, deleteOwnAccount, openMatchPost, schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { fixedWindowLimiter } from '../src/rate-limit'

/*
 * Games individual players join (ADR 0053), end to end on PGlite (real migrations and RLS).
 * A fake authenticator maps "Bearer user:<id>" to that user.
 */

const NOW = new Date('2027-06-01T03:00:00Z')
const H = 3_600_000
const here = { lat: 10.73, lng: 106.72 }
let db: Database
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
let app: ReturnType<typeof createApp>

let organiser: string
let player: string
let other: string
let clubAdmin: string
let clubId: string
let strangerClub: string

const big = () => fixedWindowLimiter({ limit: 10_000, windowMs: 60_000 })

function call(method: string, path: string, user?: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

const game = (over: Record<string, unknown> = {}) => ({
  sport: 'football',
  format: 'open_session',
  venueName: 'Pitch 7',
  venueLocation: here,
  startsAt: new Date(NOW.getTime() + 48 * H).toISOString(),
  endsAt: new Date(NOW.getTime() + 49.5 * H).toISOString(),
  capacity: 2,
  ...over,
})

async function seedUser(name: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ name, email: `${name.toLowerCase()}@example.test` })
    .returning({ id: schema.users.id })
  return u!.id
}

async function seedClub(name: string, admin: string) {
  const [c] = await db
    .insert(schema.clubs)
    .values({ name, sport: 'football', inviteCode: `INV${name.toUpperCase()}`, createdBy: admin })
    .returning({ id: schema.clubs.id })
  await db
    .insert(schema.clubMembers)
    .values({ clubId: c!.id, userId: admin, role: 'admin', status: 'active' })
  return c!.id
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, auth, now: () => NOW, limiters: { anonymous: big(), user: big() } })
  organiser = await seedUser('Organiser')
  player = await seedUser('Player')
  other = await seedUser('Other')
  clubAdmin = await seedUser('ClubAdmin')
  clubId = await seedClub('Games', clubAdmin)
  strangerClub = await seedClub('Stranger', other)
}, 120_000)

describe('games API', () => {
  test('every game route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, { operationId: string }>>
    }
    const ops = new Set(
      Object.values(doc.paths).flatMap((p) => Object.values(p).map((o) => o.operationId)),
    )
    for (const name of Object.keys(gameRoutes)) expect(ops, name).toContain(name)
  })

  test('create, join, waitlist, leave and the move-up offer', async () => {
    const created = await call('POST', '/v1/games', organiser, game())
    expect(created.status).toBe(201)
    const g = GameView.parse(await created.json())
    expect(g).toMatchObject({ viewerRole: 'organiser', joinMode: 'instant', slotState: 'open' })

    const j1 = GameView.parse(await (await call('POST', `/v1/games/${g.id}/join`, player)).json())
    expect(j1.myPlace!.state).toBe('confirmed')
    await call('POST', `/v1/games/${g.id}/join`, clubAdmin, {})
    const j3 = GameView.parse(await (await call('POST', `/v1/games/${g.id}/join`, other)).json())
    expect(j3.myPlace).toMatchObject({ state: 'waitlisted', waitlistPosition: 1 })
    await problem(await call('POST', `/v1/games/${g.id}/join`, player), 409, 'already_in_game')

    const left = await call('POST', `/v1/games/${g.id}/leave`, player)
    expect(left.status).toBe(200)
    const offered = GameView.parse(await (await call('GET', `/v1/games/${g.id}`, other)).json())
    expect(offered.myPlace!.state).toBe('offered')
    const conf = GameView.parse(
      await (await call('POST', `/v1/games/${g.id}/confirm`, other)).json(),
    )
    expect(conf.myPlace!.state).toBe('confirmed')

    const mine = MyGameList.parse(await (await call('GET', '/v1/me/games', other)).json())
    expect(mine.items.map((i) => i.game.id)).toContain(g.id)
  })

  test('validation, auth and visibility failures', async () => {
    await problem(
      await call('POST', '/v1/games', organiser, game({ capacity: 1 })),
      400,
      'validation_failed',
    )
    await problem(await call('POST', '/v1/games', organiser, '{'), 400, 'bad_request')
    await problem(await call('POST', '/v1/games', undefined, game()), 401, 'unauthenticated')
    await problem(
      await call('POST', '/v1/games', organiser, game({ pricePerPerson: 50_000 })),
      409,
      'payment_account_required',
    )
    const g = GameView.parse(
      await (await call('POST', '/v1/games', organiser, game({ visibility: 'unlisted' }))).json(),
    )
    await problem(await call('GET', `/v1/games/${g.id}`, other), 404, 'not_found')
    await problem(await call('POST', `/v1/games/${g.id}/join`, other), 404, 'not_found')
    const viaLink = await call('GET', `/v1/games/${g.id}?shareToken=${g.shareToken}`, other)
    expect(GameView.parse(await viaLink.json())).toMatchObject({
      viewerRole: 'visitor',
      places: [],
    })
    await problem(await call('POST', `/v1/games/${g.id}/lock`, other), 404, 'not_found')
    await problem(await call('GET', '/v1/games/not-a-uuid', other), 400, 'validation_failed')
  })

  test('organiser actions: request mode, accept, mark paid, lock, cancel', async () => {
    await call('PUT', '/v1/me/payment-account', organiser, {
      bankBin: '970436',
      accountNumber: '0011223344',
      accountName: 'ORGANISER',
    })
    const acc = OrganiserPaymentAccountView.parse(
      await (await call('GET', '/v1/me/payment-account', organiser)).json(),
    )
    expect(acc.sepayConnected).toBe(false)
    const key = await call('POST', '/v1/me/payment-account/sepay-key', organiser)
    expect(key.status).toBe(201)
    expect(WebhookKeyIssued.parse(await key.json()).webhookPath).toBe(
      `/v1/webhooks/sepay/organisers/${organiser}`,
    )

    const g = GameView.parse(
      await (
        await call(
          'POST',
          '/v1/games',
          organiser,
          game({ joinMode: 'request', pricePerPerson: 40_000 }),
        )
      ).json(),
    )
    const req = GameView.parse(await (await call('POST', `/v1/games/${g.id}/join`, player)).json())
    expect(req.myPlace!.state).toBe('requested')
    const placeId = req.myPlace!.id
    await problem(
      await call('POST', `/v1/games/${g.id}/places/${placeId}/accept`, player),
      403,
      'not_organiser',
    )
    const acc2 = GameView.parse(
      await (await call('POST', `/v1/games/${g.id}/places/${placeId}/accept`, organiser)).json(),
    )
    expect(acc2.places[0]!.state).toBe('confirmed')
    const paid = GameView.parse(
      await (
        await call('POST', `/v1/games/${g.id}/places/${placeId}/paid`, organiser, { paid: true })
      ).json(),
    )
    expect(paid.places[0]!.paid).toBe(true)
    const mine = GameView.parse(await (await call('GET', `/v1/games/${g.id}`, player)).json())
    expect(mine.myPlace).toMatchObject({ amountDue: 40_000, paid: true })
    expect(
      GameView.parse(await (await call('POST', `/v1/games/${g.id}/lock`, organiser)).json())
        .slotState,
    ).toBe('locked')
    expect(
      GameView.parse(await (await call('POST', `/v1/games/${g.id}/cancel`, organiser)).json())
        .status,
    ).toBe('cancelled')

    await problem(
      await call('POST', `/v1/webhooks/sepay/organisers/${organiser}`, undefined, { id: 1 }),
      401,
      'webhook_unauthorized',
    )
  })

  test('a club game needs the club context; other clubs are not found', async () => {
    const ok = await call('POST', '/v1/games', clubAdmin, game({ clubId }))
    expect(ok.status).toBe(201)
    expect(GameView.parse(await ok.json()).club!.id).toBe(clubId)
    await problem(
      await call('POST', '/v1/games', clubAdmin, game({ clubId: strangerClub })),
      404,
      'not_found',
    )
  })

  describe('one public game without signing in', () => {
    const path = (id: string) => `/v1/discovery/games/${id}`
    const make = async (host: string, over: Record<string, unknown> = {}) =>
      GameView.parse(await (await call('POST', '/v1/games', host, game(over))).json())
    const read = async (id: string) => {
      const res = await call('GET', path(id))
      expect(res.status).toBe(200)
      return PublicGameResponse.strict().parse(await res.json()).game
    }

    test('open, full, locked, over and cancelled; the same body and headers as the feed', async () => {
      const host = await seedUser('PublicHost')
      const g = await make(host, { note: 'Bring water', capacity: 2 })
      const raw = await call('GET', path(g.id))
      const feed = await call('GET', `/v1/discovery/feed?format=open_session&limit=50`)
      for (const h of ['cache-control', 'vary', 'ratelimit-limit'])
        expect(raw.headers.get(h), h).toBe(feed.headers.get(h))
      const inFeed = OpenFeedResponse.parse(await feed.json()).items.find(
        (i) => i.kind === 'game' && i.game.game.id === g.id,
      )
      const body = (await raw.json()) as unknown
      expect(body).toEqual({ game: inFeed!.kind === 'game' && inFeed!.game.game })
      expect(body).toMatchObject({ game: { status: 'open', organiserName: 'PublicHost' } })

      const etag = raw.headers.get('etag')!
      const again = await app.request(path(g.id), { headers: { 'if-none-match': etag } })
      expect(again.status).toBe(304)

      await call('POST', `/v1/games/${g.id}/join`, player)
      await call('POST', `/v1/games/${g.id}/join`, other)
      expect(await read(g.id)).toMatchObject({ slotState: 'full', taken: 2, placesLeft: 0 })
      await call('POST', `/v1/games/${g.id}/lock`, host)
      expect((await read(g.id)).status).toBe('locked')
      await db.execute(`update games set status = 'played', played_at = now() where id = '${g.id}'`)
      expect((await read(g.id)).status).toBe('played')

      const off = await make(host)
      const old = (await call('GET', path(off.id))).headers.get('etag')!
      await call('POST', `/v1/games/${off.id}/cancel`, host, { note: 'My knee' })
      // The old copy is not confirmed, and the reason stays with the people in the game.
      const now = await app.request(path(off.id), { headers: { 'if-none-match': old } })
      expect(now.status).toBe(200)
      const text = await now.text()
      expect(JSON.parse(text)).toMatchObject({ game: { status: 'cancelled' } })
      expect(text).not.toContain('My knee')
    })

    test('unknown and link-only games answer the same, to anybody and with the link', async () => {
      const host = await seedUser('HiddenHost')
      const g = await make(host, { visibility: 'unlisted' })
      expect(g.shareToken).toBeTruthy()
      const answer = async (id: string, query = '', user?: string) => {
        const res = await call('GET', path(id) + query, user)
        const { instance, ...body } = Problem.parse(await res.json())
        expect(instance).toBe(path(id))
        const headers = Object.fromEntries(res.headers)
        delete headers['ratelimit-remaining']
        return { status: res.status, headers, body }
      }
      const unknown = await answer('0197f000-0000-7000-8000-000000000000')
      expect(unknown).toMatchObject({ status: 404, body: { code: 'not_found' } })
      expect(unknown.headers['cache-control']).toBe('no-store')
      expect(await answer(g.id)).toEqual(unknown)
      expect(await answer(g.id, `?shareToken=${g.shareToken}`)).toEqual(unknown)
      expect(await answer(g.id, '', host)).toEqual(unknown)
      await problem(await call('GET', path('nope')), 400, 'validation_failed')
    })

    test('no player, phone, bank detail or link in it; a host who is gone has no name', async () => {
      const host = await seedUser('Secret Host')
      await db.execute(`update users set phone_number = '+84901112223' where id = '${host}'`)
      await call('PUT', '/v1/me/payment-account', host, {
        bankBin: '970436',
        accountNumber: '9988776655',
        accountName: 'SECRET HOLDER',
      })
      const g = await make(host, { pricePerPerson: 50_000, capacity: 4 })
      await call('POST', `/v1/games/${g.id}/join`, player)
      const text = async () => (await call('GET', path(g.id))).text()
      const before = await text()
      for (const trace of [
        host,
        player,
        '"Player"',
        '1112223',
        '9988776655',
        'SECRET',
        g.shareToken!,
      ])
        expect(before).not.toContain(trace)
      await call('POST', `/v1/games/${g.id}/cancel`, host)
      await deleteOwnAccount(db, { userId: host }, NOW)
      expect(await read(g.id)).toMatchObject({ organiserName: '', status: 'cancelled', note: null })
      expect(await text()).not.toContain('Secret Host')
    })

    test('the given name of the host and no note with a contact, the same for everybody', async () => {
      const host = await seedUser('Tran Van Minhhost')
      const g = await make(host, { note: 'Ring 0912 345 678', capacity: 4 })
      const clean = await make(host, { note: 'Bring water' })
      await call('POST', `/v1/games/${g.id}/join`, player)
      const feed = '/v1/discovery/feed?limit=50'
      const box = 'minLat=10.7&minLng=106.7&maxLat=10.8&maxLng=106.8'
      const routes = [path(g.id), feed, `/v1/discovery/game-pins?${box}`]
      for (const route of routes) {
        const anonymous = await call('GET', route)
        expect(anonymous.headers.get('cache-control')).toMatch(/^public, /)
        const text = await anonymous.text()
        expect(text).not.toContain('Tran Van')
        expect(text).not.toContain('345 678')
        // A public address has one answer, so the cache cannot hold anybody else's: not the host's either.
        for (const who of [host, player, other]) {
          const signedIn = await call('GET', route, who)
          expect(await signedIn.text(), route).toBe(text)
          expect(signedIn.headers.get('etag')).toBe(anonymous.headers.get('etag'))
        }
      }
      expect(await read(g.id)).toMatchObject({ organiserName: 'Minhhost', note: null })
      expect(await read(clean.id)).toMatchObject({ organiserName: 'Minhhost', note: 'Bring water' })

      // Signed in, through their own addresses, people see what they saw, and no shared cache keeps it.
      const full = { organiserName: 'Tran Van Minhhost', note: 'Ring 0912 345 678' }
      for (const who of [host, player, other]) {
        const res = await call('GET', `/v1/games/${g.id}`, who)
        expect(res.headers.get('cache-control')).toBe('no-store')
        expect(GameView.parse(await res.json())).toMatchObject(full)
      }
      const club = await call('GET', `/v1/clubs/${clubId}/discovery/feed?limit=50`, clubAdmin)
      expect(club.headers.get('cache-control')).toMatch(/^private, /)
      expect(club.headers.get('vary')).toBe('authorization')
      const seen = OpenFeedResponse.parse(await club.json()).items.flatMap((i) =>
        i.kind === 'game' && i.game.game.id === g.id ? [i.game.game] : [],
      )
      expect(seen).toMatchObject([full])
    })

    test('it draws on the budget of the feed', async () => {
      const prev = app
      const one = fixedWindowLimiter({ limit: 1, windowMs: 60_000 })
      app = createApp({ db, auth, now: () => NOW, limiters: { anonymous: one, user: big() } })
      try {
        expect((await call('GET', '/v1/discovery/feed')).status).toBe(200)
        const res = await call('GET', path('0197f000-0000-7000-8000-000000000000'))
        expect(res.headers.get('retry-after')).not.toBeNull()
        await problem(res, 429, 'rate_limited')
      } finally {
        app = prev
      }
    })
  })

  test('the open feed merges match posts and games, soonest first; pins for games', async () => {
    const fresh = await createPgliteDatabase('pglite://memory')
    await migratePglite(fresh)
    const prev = app
    app = createApp({
      db: fresh,
      auth,
      now: () => NOW,
      limiters: { anonymous: big(), user: big() },
    })
    try {
      const [o] = await fresh
        .insert(schema.users)
        .values({ name: 'FeedOrg', email: 'feedorg@example.test' })
        .returning({ id: schema.users.id })
      const [c] = await fresh
        .insert(schema.clubs)
        .values({ name: 'Host FC', sport: 'football', inviteCode: 'INVHOST', createdBy: o!.id })
        .returning({ id: schema.clubs.id })
      await fresh
        .insert(schema.clubMembers)
        .values({ clubId: c!.id, userId: o!.id, role: 'admin', status: 'active' })
      const ctx = { clubId: c!.id, userId: o!.id, role: 'admin' as const }
      const post: MatchPostInput = {
        venueId: null,
        venueName: 'Match Pitch',
        venueLocation: { lat: here.lat + 0.002, lng: here.lng },
        startsAt: new Date(NOW.getTime() + 30 * H).toISOString(),
        endsAt: new Date(NOW.getTime() + 31.5 * H).toISOString(),
        pitchType: 'seven_a_side',
        levelMin: 1,
        levelMax: 5,
        feeSplit: 'split_even',
        depositAmount: 0,
        visibility: 'public',
        note: 'zalo.me/hostfc',
      }
      const m = await createMatchPost(fresh, ctx, post, NOW)
      await openMatchPost(fresh, ctx, m.id, NOW)
      // A match post between teams keeps the same rule: in the feed, the match list and behind its link.
      for (const route of [
        'feed',
        'matches',
        'match-pins?minLat=10.7&minLng=106.7&maxLat=10.8&maxLng=106.8',
      ]) {
        const text = await (await call('GET', `/v1/discovery/${route}`)).text()
        expect(text, route).toContain(m.id)
        expect(text, route).not.toContain('hostfc')
      }
      const link = await (await call('GET', `/v1/match-posts/${m.shareToken}`)).text()
      expect(link).toContain(m.id)
      expect(link).not.toContain('hostfc')
      const g1 = GameView.parse(await (await call('POST', '/v1/games', o!.id, game())).json())
      const g0 = GameView.parse(
        await (
          await call(
            'POST',
            '/v1/games',
            o!.id,
            game({
              startsAt: new Date(NOW.getTime() + 20 * H).toISOString(),
              endsAt: new Date(NOW.getTime() + 21 * H).toISOString(),
            }),
          )
        ).json(),
      )
      const q = `lat=${here.lat}&lng=${here.lng}&limit=2`
      const page1 = OpenFeedResponse.parse(
        await (await call('GET', `/v1/discovery/feed?${q}`)).json(),
      )
      expect(page1.items.map((i) => i.kind)).toEqual(['game', 'match'])
      expect(page1.items[0]).toMatchObject({ kind: 'game', game: { game: { id: g0.id } } })
      expect(page1.nextCursor).not.toBeNull()
      const page2 = OpenFeedResponse.parse(
        await (
          await call(
            'GET',
            `/v1/discovery/feed?${q}&cursor=${encodeURIComponent(page1.nextCursor!)}`,
          )
        ).json(),
      )
      expect(page2.items).toHaveLength(1)
      expect(page2.items[0]).toMatchObject({ kind: 'game', game: { game: { id: g1.id } } })
      expect(page2.nextCursor).toBeNull()

      const onlyGames = OpenFeedResponse.parse(
        await (await call('GET', `/v1/discovery/feed?${q}&format=open_session&limit=10`)).json(),
      )
      expect(onlyGames.items.every((i) => i.kind === 'game')).toBe(true)

      const pins = GamePinResponse.parse(
        await (
          await call(
            'GET',
            '/v1/discovery/game-pins?minLat=10.7&minLng=106.7&maxLat=10.8&maxLng=106.8',
          )
        ).json(),
      )
      expect(pins.pins).toHaveLength(1)
      expect(pins.pins[0]).toMatchObject({ count: 2, next: { gameId: g0.id } })
      await problem(
        await call('GET', '/v1/discovery/game-pins?minLat=10&minLng=106&maxLat=13&maxLng=109'),
        400,
        'bbox_too_large',
      )
    } finally {
      app = prev
    }
  }, 120_000)
})
