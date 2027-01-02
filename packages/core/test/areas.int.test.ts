/**
 * Areas of the map and the way to a pitch (ADR 0067): outlines by code, games inside an outline
 * (not its box), and a route whose starting point is kept nowhere.
 */
import {
  GamePinQuery,
  MapPlaceQuery,
  OpenGameQuery,
  OpenMatchPinQuery,
  OpenMatchQuery,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import {
  areasByCode,
  distancesToAreas,
  getAreaOutline,
  listAreas,
  listUnitNames,
  mapAreasVersion,
  pointsInArea,
  replaceMapAreas,
  unitsAt,
  type MapAreaInput,
} from '../src/areas'
import { searchMapPlaces, searchOpenMatchPins, searchOpenMatches } from '../src/discovery'
import { createGame, searchOpenGamePins, searchOpenGames } from '../src/games'
import { createMatchPost, openMatchPost } from '../src/matches/repository'
import { findRoute, RouteError, type RouteAnswer, type Router } from '../src/routing'
import { squareArea } from './helpers/areas'
import { createTestDb, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let org: string
const H = 3_600_000
const NOW = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(NOW.getTime() + h * H).toISOString()

const bare: MapAreaInput = {
  code: '27628',
  kind: 'commune',
  provinceId: 'ho-chi-minh-city',
  name: 'Not Drawn',
  shape: null,
}
const areas: MapAreaInput[] = [
  squareArea('79', { at: [10.7, 106.6], side: 0.3 }),
  squareArea('01', { at: [20.9, 105.7], side: 0.3, provinceId: 'ha-noi' }),
  // An L: its north-east quarter belongs to nobody here.
  squareArea('27000', { at: [10.7, 106.6], notched: true, neighbours: ['27001', '27628'] }),
  squareArea('27001', { at: [10.7, 106.7], neighbours: ['27000'] }),
  bare,
]

/** In 27000, in the notch of its box, in 27001. */
const inside = { lat: 10.72, lng: 106.62 }
const notch = { lat: 10.78, lng: 106.68 }
const beside = { lat: 10.75, lng: 106.75 }

const game = async (venueLocation: { lat: number; lng: number }, over = {}) =>
  createGame(
    t.db,
    { userId: org },
    {
      sport: 'badminton',
      format: 'open_session' as const,
      venueName: 'Hall',
      venueLocation,
      startsAt: at(48),
      endsAt: at(50),
      capacity: 4,
      ...over,
    },
    NOW,
  )

let games: { inside: string; notch: string; beside: string }

beforeAll(async () => {
  t = await createTestDb()
  org = await seedUser(t, 'Organiser')
  await replaceMapAreas(t.db, { version: 'osm-a-f1', areas })
  games = {
    inside: (await game(inside)).id,
    notch: (await game(notch)).id,
    beside: (await game(beside)).id,
  }
}, 120_000)
afterAll(async () => {
  await t?.close()
})

describe('distancesToAreas (ADR 0098)', () => {
  test('metres to the nearest outline, 0 inside, and the units not drawn', async () => {
    const r = await distancesToAreas(t.db, ['27000', '27628'], [inside, beside, notch])
    expect(r.missing).toEqual(['27628'])
    expect(r.distancesM[0]).toBe(0)
    expect(r.distancesM[1]).toBeGreaterThan(5_000)
    expect(r.distancesM[2]).toBeGreaterThan(0)
    const both = await distancesToAreas(t.db, ['27000', '27001'], [beside])
    expect(both).toEqual({ distancesM: [0], missing: [] })
  })

  test('nothing drawn, unknown or asked', async () => {
    expect(await distancesToAreas(t.db, ['27628'], [inside])).toEqual({
      distancesM: [null],
      missing: ['27628'],
    })
    expect(await distancesToAreas(t.db, ['x', '99999'], [inside])).toEqual({
      distancesM: [null],
      missing: ['x', '99999'],
    })
    expect(await distancesToAreas(t.db, ['27000'], [])).toEqual({ distancesM: [], missing: [] })
  })
})

describe('areas', () => {
  test('the provinces, or the units of one', async () => {
    expect((await listAreas(t.db)).items.map((a) => a.code)).toEqual(['01', '79'])
    const units = (await listAreas(t.db, { province: 'ho-chi-minh-city' })).items
    expect(units.map((a) => [a.code, a.name, a.mark !== null])).toEqual([
      ['27000', 'Ward 27000', true],
      ['27001', 'Ward 27001', true],
      ['27628', 'Not Drawn', false],
    ])
  })

  test('the names of every unit, and no province', async () => {
    const all = await listUnitNames(t.db)
    expect(all).toContainEqual({
      code: '27000',
      kind: 'ward',
      provinceId: 'ho-chi-minh-city',
      name: 'Ward 27000',
    })
    expect(all.some((a) => a.kind === 'province')).toBe(false)
  })

  test('an outline with its neighbours in order; none is null, not a made-up shape', async () => {
    const a = await getAreaOutline(t.db, '27000')
    expect(a).toMatchObject({ kind: 'ward', version: 'osm-a-f1' })
    expect(a.polygons![0]![0]).toHaveLength(7)
    expect(a.polygons![0]![0]![0]).toEqual([106.6, 10.7])
    expect(a.around).toHaveLength(1)
    expect(a.neighbours.map((n) => n.code)).toEqual(['27001', '27628'])
    expect(a.attribution.license).toBe('ODbL-1.0')

    const none = await getAreaOutline(t.db, '27628')
    expect(none).toMatchObject({ name: 'Not Drawn', polygons: null, frame: null, mark: null })
  })

  test('unknown and malformed codes', async () => {
    await expect(getAreaOutline(t.db, '99999')).rejects.toMatchObject({ code: 'not_found' })
    for (const code of ['', '7', '790', "79' or 1=1", '../79', '2700000']) {
      await expect(getAreaOutline(t.db, code)).rejects.toMatchObject({ code: 'validation_failed' })
    }
    expect([...(await areasByCode(t.db, ['27000', '99999', 'x'])).keys()]).toEqual(['27000'])
  })

  test('which unit a point stands in, by its outline', async () => {
    expect(await unitsAt(t.db, [beside, notch, inside])).toEqual(['27001', null, '27000'])
    expect(await unitsAt(t.db, [])).toEqual([])
  })

  test('whether points lie in one area, a province or a unit', async () => {
    expect(await pointsInArea(t.db, '27000', [beside, notch, inside])).toEqual([false, false, true])
    expect(await pointsInArea(t.db, '79', [beside, notch, inside])).toEqual([true, true, true])
    expect(await pointsInArea(t.db, '99999', [inside])).toEqual([false])
    expect(await pointsInArea(t.db, '79', [])).toEqual([])
  })

  test('the search field finds every unit with an outline, by name, with its code', async () => {
    const { items } = await searchMapPlaces(t.db, MapPlaceQuery.parse({ q: 'ward 27000' }))
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'ward', code: '27000', provinceId: 'ho-chi-minh-city' }),
    )
    expect((await searchMapPlaces(t.db, MapPlaceQuery.parse({ q: 'Not Drawn' }))).items).toEqual([])
  })

  test('a new version replaces every row; a broken one leaves the old', async () => {
    const broken = { ...squareArea('27002', { at: [10, 106] }), kind: 'province' as const }
    await expect(
      replaceMapAreas(t.db, { version: 'osm-b-f1', areas: [broken] }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    expect(await mapAreasVersion(t.db)).toBe('osm-a-f1')
    await replaceMapAreas(t.db, { version: 'osm-b-f1', areas })
    expect(await mapAreasVersion(t.db)).toBe('osm-b-f1')
  })

  test('the app role reads and cannot write', async () => {
    await expect(
      t.raw.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_app`)
        await tx.execute(sql`delete from map_areas`)
      }),
    ).rejects.toThrow()
  })
})

describe('games inside an area', () => {
  const window = { from: at(1), to: at(100) }
  test('the outline decides, not its box; no box is needed', async () => {
    const list = await searchOpenGames(t.db, OpenGameQuery.parse({ area: '27000', ...window }), {
      now: NOW,
    })
    expect(list.items.map((i) => i.game.id)).toEqual([games.inside])
    const pins = await searchOpenGamePins(t.db, GamePinQuery.parse({ area: '27000', ...window }), {
      now: NOW,
    })
    expect(pins.pins.map((p) => p.next.gameId)).toEqual([games.inside])
    const city = await searchOpenGames(t.db, OpenGameQuery.parse({ area: '79', ...window }), {
      now: NOW,
    })
    expect(city.items).toHaveLength(3)
  })
  test('with a box: what is in both', async () => {
    const box = { minLat: 10.7, minLng: 106.7, maxLat: 10.8, maxLng: 106.8 }
    const read = (area: string) =>
      searchOpenGames(t.db, OpenGameQuery.parse({ area, ...box, ...window }), { now: NOW })
    expect((await read('27000')).items).toEqual([])
    expect((await read('79')).items.map((i) => i.game.id)).toEqual([games.beside])
  })
  test('an area without an outline holds nothing; neither area nor box is refused', async () => {
    const q = OpenGameQuery.parse({ area: '27628', ...window })
    expect((await searchOpenGames(t.db, q, { now: NOW })).items).toEqual([])
    await expect(
      searchOpenGames(t.db, OpenGameQuery.parse(window), { now: NOW }),
    ).rejects.toMatchObject({ problemCode: 'invalid_location' })
  })
  test('match posts between teams follow the same outline', async () => {
    const club = await seedClub(t, 'Hosts', org)
    const ctx = { clubId: club, userId: org, role: 'admin' as const }
    const post = async (venueLocation: { lat: number; lng: number }) => {
      const p = await createMatchPost(
        t.db,
        ctx,
        {
          venueId: null,
          pitchType: 'seven_a_side',
          startsAt: at(48),
          endsAt: at(49.5),
          venueName: 'Pitch',
          venueLocation,
          levelMin: 1,
          levelMax: 2,
          feeSplit: 'split_even',
          pitchFee: 600_000,
          depositAmount: 0,
          visibility: 'public',
        },
        NOW,
      )
      await openMatchPost(t.db, ctx, p.id, NOW)
      return p.id
    }
    const mine = await post(inside)
    await post(notch)
    const q = { area: '27000', level: 'any', ...window }
    const list = await searchOpenMatches(t.db, null, OpenMatchQuery.parse(q), { now: NOW })
    expect(list.items.map((i) => i.post.id)).toEqual([mine])
    const pins = await searchOpenMatchPins(t.db, null, OpenMatchPinQuery.parse(q), { now: NOW })
    expect(pins.pins.map((p) => p.count)).toEqual([1])
  })
})

describe('findRoute', () => {
  const from = { lat: 10.731, lng: 106.649 }
  const found = {
    metres: 5200,
    line: [
      [106.649, 10.731],
      [106.62, 10.72],
    ] as [number, number][],
    roads: [{ name: 'Road', metres: 5200, turn: 'straight' as const }],
  }
  const router = (answer: RouteAnswer): Router => ({ route: vi.fn(async () => answer) })

  test('to a game: the server looks its position up', async () => {
    const r = router(found)
    const way = await findRoute(t.db, null, { from, to: { kind: 'game', id: games.inside } }, r)
    expect(way).toMatchObject({ metres: 5200, to: inside })
    expect(r.route).toHaveBeenCalledWith(from, inside)
  })

  test('only places the caller may see', async () => {
    const hidden = (await game(inside, { visibility: 'unlisted' })).id
    const to = { kind: 'game' as const, id: hidden }
    const err = await findRoute(t.db, null, { from, to }, router(found)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RouteError)
    expect(err).toMatchObject({ code: 'not_found', problemCode: 'not_found' })
    // Its organiser sees it.
    expect(await findRoute(t.db, { userId: org }, { from, to }, router(found))).toBeTruthy()
  })

  test('nothing to go to, no way, no router: each its own code, none with the position', async () => {
    const nowhere = (await game(inside, { venueLocation: undefined, venueName: 'Somewhere' })).id
    const to = { kind: 'game' as const, id: games.inside }
    // Each starts when it is awaited: a refusal nobody waits for yet fails the run.
    const cases: [() => Promise<unknown>, string, string][] = [
      [
        () => findRoute(t.db, null, { from, to: { ...to, id: nowhere } }, router(found)),
        'destination_unplaced',
        'not_found',
      ],
      [() => findRoute(t.db, null, { from, to }, router('no_route')), 'no_route', 'not_found'],
      [
        () => findRoute(t.db, null, { from, to }, router('unavailable')),
        'router_unavailable',
        'unavailable',
      ],
      [() => findRoute(t.db, null, { from, to }, null), 'router_unavailable', 'unavailable'],
      [
        () =>
          findRoute(
            t.db,
            null,
            { from, to: { kind: 'venue', id: '00000000-0000-4000-8000-000000000000' } },
            router(found),
          ),
        'not_found',
        'not_found',
      ],
    ]
    for (const [call, problemCode, code] of cases) {
      const e = await call().catch((x: unknown) => x)
      expect(e).toMatchObject({ problemCode, code })
      expect(`${String(e)}${(e as Error).stack}${JSON.stringify(e)}`).not.toMatch(
        /10\.731|106\.649/,
      )
    }
  })

  test('no query carries the position', async () => {
    const seen: string[] = []
    const spy = vi.spyOn(t.client, 'query')
    await findRoute(t.db, null, { from, to: { kind: 'game', id: games.inside } }, router(found))
    for (const c of spy.mock.calls) seen.push(JSON.stringify(c))
    spy.mockRestore()
    expect(seen.join()).not.toMatch(/10\.731|106\.649/)
  })
})
