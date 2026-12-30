import { beforeAll, describe, expect, test } from 'vitest'
import { PlayedGameList, PlayedWards, Problem } from '@scm/contract'
import {
  createGame,
  joinGame,
  replaceMapAreas,
  runGameSweep,
  schema,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'

/* The caller's own wards (ADR 0075), end to end on PGlite: theirs only, and kept by no cache. */

const NOW = new Date('2027-06-01T03:00:00Z')
const H = 3_600_000
const at = (h: number) => new Date(NOW.getTime() + h * H)
let app: ReturnType<typeof createApp>
let db: Database
let player: string
let other: string

const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
const get = (path: string, user?: string) =>
  app.request(path, { headers: user ? { authorization: `Bearer user:${user}` } : {} })

async function refused(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('cache-control')).toBe('private, no-store')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, auth, now: () => NOW })
  const users = await db
    .insert(schema.users)
    .values(['player', 'other'].map((name) => ({ name, email: `${name}@example.test` })))
    .returning({ id: schema.users.id })
  player = users[0]!.id
  other = users[1]!.id
  await replaceMapAreas(db, {
    version: 'osm-a-f1',
    areas: [
      {
        code: '27000',
        kind: 'ward',
        provinceId: 'ho-chi-minh-city',
        name: 'Ward 27000',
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
      },
    ],
  })
  for (const venueLocation of [{ lat: 10.75, lng: 106.65 }, undefined]) {
    const g = await createGame(
      db,
      { userId: other },
      {
        sport: 'badminton',
        format: 'open_session',
        venueName: 'Hall',
        venueLocation,
        startsAt: at(venueLocation ? 24 : 30).toISOString(),
        endsAt: at(venueLocation ? 26 : 32).toISOString(),
        capacity: 4,
      },
      NOW,
    )
    await joinGame(db, { userId: player }, g.id, {}, NOW)
  }
  await runGameSweep(db, { now: at(48) })
}, 180_000)

describe('GET /v1/me/wards', () => {
  test('my wards and the games without one, in no cache', async () => {
    const res = await get('/v1/me/wards', player)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('etag')).toBeNull()
    const mine = PlayedWards.parse(await res.json())
    expect(mine).toMatchObject({ games: 2, withoutWard: 1, wards: [{ code: '27000', games: 1 }] })
  })
  test('somebody else gets their own, which is empty; nobody gets none', async () => {
    const theirs = PlayedWards.parse(await (await get('/v1/me/wards', other)).json())
    expect(theirs).toEqual({ wards: [], games: 0, withoutWard: 0 })
    await refused(await get('/v1/me/wards'), 401, 'unauthenticated')
  })
})

describe('GET /v1/me/played-games', () => {
  test('of one ward, or of none', async () => {
    const list = async (ward: string, user = player) =>
      PlayedGameList.parse(await (await get(`/v1/me/played-games?ward=${ward}`, user)).json()).items
    expect(await list('27000')).toMatchObject([{ kind: 'game', venueName: 'Hall' }])
    expect(await list('none')).toHaveLength(1)
    expect(await list('27000', other)).toEqual([])
  })
  test('needs a sign-in and a ward', async () => {
    await refused(await get('/v1/me/played-games?ward=27000'), 401, 'unauthenticated')
    await refused(await get('/v1/me/played-games', player), 400, 'validation_failed')
    await refused(await get('/v1/me/played-games?ward=x', player), 400, 'validation_failed')
  })
})
