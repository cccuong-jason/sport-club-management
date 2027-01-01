import { ExternalGameList, Problem, buildOpenApiDocument, type ExternalGame } from '@scm/contract'
import { saveExternalGames, setExternalGamesEnabled, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { beforeAll, expect, test } from 'vitest'
import { createApp } from '../src/app'
import { disabledAuthenticator } from '../src/auth'
import { fixedWindowLimiter } from '../src/rate-limit'

/* GET /v1/external-games (ADR 0074) over PGlite. Games are made up. */

const NOW = new Date('2030-03-01T00:00:00.000Z')
const PATH = '/v1/external-games'
const owner = { kind: 'cli', name: 'test', role: 'admin' } as const
let db: Database

const app = (limit = 1_000) => {
  const limiter = () => fixedWindowLimiter({ limit, windowMs: 60_000 })
  return createApp({
    db,
    auth: disabledAuthenticator,
    now: () => NOW,
    limiters: { anonymous: limiter(), user: limiter() },
  })
}
const game = (n: number): ExternalGame => ({
  source: 'site',
  sourceName: 'Site',
  sourceUrl: `https://site.test/games/${n}`,
  sport: n % 2 ? 'badminton' : 'tennis',
  startsAt: `2030-03-0${n + 1}T18:00:00+07:00`,
  endsAt: `2030-03-0${n + 1}T20:00:00+07:00`,
  venueName: 'Riverside',
  area: { ward: null, district: 'Go Vap', province: 'Ho Chi Minh' },
  level: null,
  price: { minVnd: 50_000, maxVnd: 70_000 },
  freePlaces: 4,
})
const get = async (query = '') => {
  const res = await app().request(PATH + query)
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return ExternalGameList.parse(await res.json())
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  await saveExternalGames(db, {
    source: 'site',
    games: [1, 2, 3].map((n) => ({
      game: game(n),
      provinceId: n === 3 ? 'ha-noi' : 'ho-chi-minh-city',
      venueId: null,
    })),
    gone: [],
    readAt: NOW,
  })
}, 180_000)

test('empty until the switch is on, and again the moment it is off', async () => {
  const same = app()
  const count = async () =>
    ((await (await same.request(PATH)).json()) as ExternalGameList).items.length
  expect(await count()).toBe(0)
  await setExternalGamesEnabled(db, owner, true)
  expect(await count()).toBe(3)
  await setExternalGamesEnabled(db, owner, false)
  expect(await count()).toBe(0)
  await setExternalGamesEnabled(db, owner, true)
})

test('the fields of a game: the facts, an id, our venue and the read time', async () => {
  const { items } = await get()
  expect(items[0]).toEqual({
    ...game(1),
    id: expect.any(String),
    venueSlug: null,
    readAt: '2030-03-01T07:00:00+07:00',
  })
  expect(JSON.stringify(items)).not.toMatch(/gameId|join|title|host|phone|note/i)
})

test('filters and pages', async () => {
  const names = (l: ExternalGameList) => l.items.map((g) => g.sourceUrl.at(-1)).join('')
  expect(names(await get('?sport=tennis'))).toBe('2')
  expect(names(await get('?province=ha-noi'))).toBe('3')
  const from = encodeURIComponent('2030-03-03T00:00:00+07:00')
  const to = encodeURIComponent('2030-03-04T00:00:00+07:00')
  expect(names(await get(`?from=${from}&to=${to}`))).toBe('2')
  const first = await get('?limit=2')
  expect(names(first)).toBe('12')
  const second = await get(`?limit=2&cursor=${first.nextCursor}`)
  expect(names(second)).toBe('3')
  expect(second.nextCursor).toBeNull()
})

test.each([
  ['?sport=chess', 'validation_failed'],
  ['?province=atlantis', 'validation_failed'],
  ['?from=tomorrow', 'validation_failed'],
  ['?limit=0', 'validation_failed'],
  ['?limit=51', 'validation_failed'],
  ['?cursor=x', 'invalid_cursor'],
  ['?from=2030-03-03T00:00:00Z&to=2030-03-02T00:00:00Z', 'invalid_time_window'],
])('400 for %s', async (query, code) => {
  const res = await app().request(PATH + query)
  expect(res.status).toBe(400)
  expect(Problem.parse(await res.json()).code).toBe(code)
})

test('rate limited', async () => {
  const one = app(1)
  expect((await one.request(PATH)).status).toBe(200)
  const res = await one.request(PATH)
  expect(res.status).toBe(429)
  expect(res.headers.get('retry-after')).toBeTruthy()
})

test('read only: one route, one method', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    expect((await app().request(PATH, { method })).status).toBe(404)
  const { paths } = buildOpenApiDocument({ title: 't', version: '1' }) as {
    paths: Record<string, object>
  }
  const mine = Object.entries(paths).filter(([p]) => p.includes('external-games'))
  expect(mine.map(([p, ops]) => [p, Object.keys(ops)])).toEqual([[PATH, ['get']]])
})
