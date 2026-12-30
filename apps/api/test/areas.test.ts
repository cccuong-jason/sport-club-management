import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { AreaList, AreaOutline, MeetingView, Problem, RouteView } from '@scm/contract'
import {
  createGame,
  replaceMapAreas,
  schema,
  valhallaRouter,
  type Database,
  type MapAreaInput,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { AREA_CACHE, VERSIONED_CACHE } from '../src/areas'
import { disabledAuthenticator } from '../src/auth'
import * as observability from '../src/observability'
import { fixedWindowLimiter } from '../src/rate-limit'

/*
 * Areas and the way to a pitch (ADR 0067), end to end on PGlite, with the router's HTTP answer
 * faked. The privacy tests look everywhere the position could be left behind.
 */

const NOW = new Date('2027-06-01T03:00:00Z')
const FROM = { lat: 10.731, lng: 106.649 }
let db: Database
let gameId: string
const big = () => fixedWindowLimiter({ limit: 10_000, windowMs: 60_000 })

const trip = {
  trip: {
    summary: { length: 5.2 },
    legs: [
      {
        // The format's own example; the client does not check where it lies.
        shape: '_p~iF~ps|U_ulLnnqC',
        maneuvers: [{ type: 1, street_names: ['Main'], length: 5.2 }],
      },
    ],
  },
}
const routerFetch = vi.fn<typeof fetch>()
const app = (over: Parameters<typeof createApp>[0] = {}) =>
  createApp({
    db,
    auth: disabledAuthenticator,
    now: () => NOW,
    limiters: { anonymous: big(), user: big() },
    routeLimiter: big(),
    router: valhallaRouter({ url: 'http://router.test:8002', fetch: routerFetch }),
    ...over,
  })
const post = (body: unknown, a = app()) =>
  a.request('/v1/map/routes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const to = () => ({ kind: 'game', id: gameId })

/** A square area with its south-west corner at 10.7, 106.6. */
const square = (code: string): MapAreaInput => ({
  code,
  kind: code.length === 2 ? 'province' : 'ward',
  provinceId: 'ho-chi-minh-city',
  name: code.length === 2 ? '' : `Ward ${code}`,
  shape: {
    polygons: [
      [
        [
          [106.6, 10.7],
          [106.7, 10.7],
          [106.7, 10.8],
          [106.6, 10.8],
          [106.6, 10.7],
        ],
      ],
    ],
    around: [],
    neighbours: [],
    frame: { minLat: 10.7, minLng: 106.6, maxLat: 10.8, maxLng: 106.7 },
    mark: { path: 'M0 0L100 0L100 100Z', width: 100, height: 100 },
  },
})

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  const text = await res.text()
  expect(Problem.parse(JSON.parse(text)).code).toBe(code)
  return text
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  await replaceMapAreas(db, {
    version: 'osm-a-f1',
    areas: [
      square('79'),
      square('27000'),
      {
        code: '27628',
        kind: 'commune',
        provinceId: 'ho-chi-minh-city',
        name: 'Not Drawn',
        shape: null,
      },
    ],
  })
  const [u] = await db
    .insert(schema.users)
    .values({ name: 'Organiser', email: 'organiser@example.test' })
    .returning({ id: schema.users.id })
  gameId = (
    await createGame(
      db,
      { userId: u!.id },
      {
        sport: 'badminton',
        format: 'open_session',
        venueName: 'Hall',
        venueLocation: { lat: 10.72, lng: 106.62 },
        startsAt: new Date(NOW.getTime() + 48 * 3_600_000).toISOString(),
        endsAt: new Date(NOW.getTime() + 50 * 3_600_000).toISOString(),
        capacity: 4,
      },
      NOW,
    )
  ).id
}, 120_000)
beforeEach(() => {
  routerFetch.mockReset()
  routerFetch.mockImplementation(async () => new Response(JSON.stringify(trip)))
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('areas', () => {
  test('lists: the provinces, and the units of one', async () => {
    const all = await app().request('/v1/map/areas')
    expect(AreaList.parse(await all.json()).items.map((a) => a.code)).toEqual(['79'])
    const res = await app().request('/v1/map/areas?province=ho-chi-minh-city')
    expect(AreaList.parse(await res.json()).items).toHaveLength(2)
    await problem(await app().request('/v1/map/areas?province=nowhere'), 400, 'validation_failed')
  })

  test('an outline, cached for good under its version, 304 when known', async () => {
    const res = await app().request('/v1/map/areas/27000')
    expect(res.headers.get('cache-control')).toBe(AREA_CACHE)
    const area = AreaOutline.parse(await res.json())
    expect(area.polygons).toHaveLength(1)
    const fixed = await app().request(`/v1/map/areas/27000?v=${area.version}`)
    expect(fixed.headers.get('cache-control')).toBe(VERSIONED_CACHE)
    const again = await app().request('/v1/map/areas/27000', {
      headers: { 'if-none-match': res.headers.get('etag')! },
    })
    expect(again.status).toBe(304)
  })

  test('no outline is an answer; a wrong code is not', async () => {
    const none = AreaOutline.parse(await (await app().request('/v1/map/areas/27628')).json())
    expect(none).toMatchObject({ name: 'Not Drawn', polygons: null })
    await problem(await app().request('/v1/map/areas/99999'), 404, 'not_found')
    for (const code of ['7', '270000', 'abc', '27000%27'])
      await problem(await app().request(`/v1/map/areas/${code}`), 400, 'validation_failed')
  })

  test('has the budget of the other public reads', async () => {
    const one = fixedWindowLimiter({ limit: 1, windowMs: 60_000 })
    const a = app({ limiters: { anonymous: one, user: big() } })
    expect((await a.request('/v1/map/areas')).status).toBe(200)
    await problem(await a.request('/v1/map/areas/79'), 429, 'rate_limited')
  })
})

describe('routes', () => {
  test('metres, line and roads; no cache keeps it', async () => {
    const res = await post({ from: FROM, to: to() })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const way = RouteView.parse(await res.json())
    expect(way).toMatchObject({ metres: 5200, to: { lat: 10.72, lng: 106.62 } })
    expect(way.roads).toEqual([{ name: 'Main', metres: 5200, turn: 'straight' }])
  })

  test('a finer position is refused, not rounded, and never reaches the router', async () => {
    for (const from of [
      { lat: 10.7312, lng: 106.649 },
      { lat: 10.731, lng: 106.64912 },
      { lat: 48.857, lng: 2.352 },
      { ...FROM, accuracy: 5 },
      null,
    ]) {
      const text = await problem(await post({ from, to: to() }), 400, 'validation_failed')
      expect(text).not.toMatch(/10\.73|106\.64|48\.8/)
    }
    await problem(await post('{'), 400, 'bad_request')
    expect(routerFetch).not.toHaveBeenCalled()
  })

  test('goes to games and venues only: a position is no destination', async () => {
    const body = { from: FROM, to: { kind: 'point', lat: 10.7, lng: 106.7 } }
    await problem(await post(body), 400, 'validation_failed')
    const unknown = { kind: 'venue', id: '00000000-0000-4000-8000-000000000000' }
    await problem(await post({ from: FROM, to: unknown }), 404, 'not_found')
  })

  test('no router, or one that is down: 503, and nothing is reported as a fault', async () => {
    const report = vi.spyOn(observability, 'reportError')
    const off = app({ router: null })
    await problem(await post({ from: FROM, to: to() }, off), 503, 'router_unavailable')
    routerFetch.mockRejectedValue(new TypeError('fetch failed'))
    await problem(await post({ from: FROM, to: to() }), 503, 'router_unavailable')
    expect(report).not.toHaveBeenCalled()
  })

  test('has a budget of its own', async () => {
    const a = app({ routeLimiter: fixedWindowLimiter({ limit: 1, windowMs: 60_000 }) })
    expect((await post({ from: FROM, to: to() }, a)).status).toBe(200)
    await problem(await post({ from: FROM, to: to() }, a), 429, 'rate_limited')
  })
})

describe('meeting points', () => {
  const from = [{ ward: '27000' }, { lat: 10.73, lng: 106.65 }]
  const meet = (body: unknown, a = app({ meetingLimiter: big() })) =>
    a.request('/v1/map/meeting-points', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  test('an answer for one caller; without venues it is empty', async () => {
    const res = await meet({ sport: 'badminton', from })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const view = MeetingView.parse(await res.json())
    expect(view.proposals).toEqual([])
    expect(view.starts).toHaveLength(2)
    expect(routerFetch).not.toHaveBeenCalled()
  })

  test('refusals name no area and are no fault', async () => {
    const report = vi.spyOn(observability, 'reportError')
    const fine = { sport: 'badminton', from: [{ lat: 10.7312, lng: 106.65 }, from[0]] }
    expect(await problem(await meet(fine), 400, 'validation_failed')).not.toMatch(/10\.73/)
    const far = { sport: 'badminton', from: [{ lat: 21.03, lng: 105.85 }, from[0]] }
    expect(await problem(await meet(far), 400, 'too_far_apart')).not.toMatch(/21\.03|27000/)
    const unknown = { sport: 'badminton', from: [{ ward: '27628' }, from[0]] }
    expect(await problem(await meet(unknown), 404, 'ward_unplaced')).not.toMatch(/27628/)
    expect(report).not.toHaveBeenCalled()
  })

  test('has a budget of its own', async () => {
    const a = app({ meetingLimiter: fixedWindowLimiter({ limit: 1, windowMs: 60_000 }) })
    expect((await meet({ sport: 'badminton', from }, a)).status).toBe(200)
    await problem(await meet({ sport: 'badminton', from }, a), 429, 'rate_limited')
  })
})

describe('the position is left nowhere', () => {
  test('not in the log, the reports, the router address or the database', async () => {
    const said: string[] = []
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void said.push(a.join(' ')))
    const report = vi.spyOn(observability, 'reportError').mockImplementation(() => {})
    await post({ from: FROM, to: to() })
    routerFetch.mockRejectedValue(new Error(`failed for ${FROM.lat},${FROM.lng}`))
    await post({ from: FROM, to: to() })
    expect(said.join('\n')).not.toMatch(/10\.731|106\.649/)
    expect(report).not.toHaveBeenCalled()
    for (const [url] of routerFetch.mock.calls) expect(String(url)).not.toMatch(/10\.7|106\./)

    const rows = (r: unknown) => (r as { rows: Record<string, unknown>[] }).rows
    const tables = rows(
      await db.execute(
        `select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
      ),
    ).map((r) => String(r.t))
    expect(tables.length).toBeGreaterThan(50)
    for (const t of tables) {
      const hit = rows(
        await db.execute(`select 1 from "${t}" x where x::text ~ '10[.]731|106[.]649' limit 1`),
      )
      expect(hit, t).toEqual([])
    }
  })

  test('Sentry is told to take no request bodies', async () => {
    const init = vi.fn()
    vi.doMock('@sentry/node', () => ({ init, captureException: vi.fn() }))
    const { initObservability } =
      await vi.importActual<typeof observability>('../src/observability')
    await initObservability({
      SENTRY_DSN: 'https://k@example.test/1',
    } as unknown as NodeJS.ProcessEnv)
    expect(init.mock.calls[0]![0]).toMatchObject({ dataCollection: { httpBodies: [] } })
    vi.doUnmock('@sentry/node')
  })
})
