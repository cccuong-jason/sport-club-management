import { beforeAll, describe, expect, test } from 'vitest'
import {
  GamePinResponse,
  GameView,
  MyGameList,
  OpenFeedResponse,
  OrganiserPaymentAccountView,
  Problem,
  WebhookKeyIssued,
  buildOpenApiDocument,
  gameRoutes,
  type MatchPostInput,
} from '@scm/contract'
import { createMatchPost, openMatchPost, schema, type Database } from '@scm/core'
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
      }
      const m = await createMatchPost(fresh, ctx, post, NOW)
      await openMatchPost(fresh, ctx, m.id, NOW)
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
