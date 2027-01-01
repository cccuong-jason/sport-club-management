/** The three public counts (ADR 0085): what makes a game finished, and which venues and provinces are counted. */
import { VenueSearchQuery } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { replaceMapAreas } from '../src/areas'
import { refreshVenueSearch, searchVenues } from '../src/discovery'
import {
  cancelGame,
  createGame,
  joinGame,
  leaveGame,
  markGameNoShow,
  runGameSweep,
} from '../src/games'
import * as m from '../src/matches/repository'
import { withPlayerStats } from '../src/player-card/repository/tx'
import { getPublicStats } from '../src/public-stats'
import { squareArea } from './helpers/areas'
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
const H = 3_600_000
const T0 = new Date('2027-04-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const me = (userId: string) => ({ userId })
let host: string
let ann: string
let ben: string

const finished = async (hours: number) => (await getPublicStats(t.db, at(hours))).gamesFinished
/** How many more are finished at `hours` once `make` has run. */
async function adds(hours: number, make: () => Promise<unknown>) {
  const before = await finished(hours)
  await make()
  return (await finished(hours)) - before
}
/** A game from hour 48 to 49 with these people in it. */
async function game(players: string[], over: { organiserPlays?: boolean } = {}) {
  const g = await createGame(
    t.db,
    me(host),
    {
      sport: 'badminton',
      format: 'open_session',
      venueName: 'Hall',
      startsAt: at(48).toISOString(),
      endsAt: at(49).toISOString(),
      capacity: 6,
      ...over,
    },
    T0,
  )
  for (const p of players) await joinGame(t.db, me(p), g.id, {}, T0)
  return g.id
}

beforeAll(async () => {
  t = await createTestDb()
  host = await seedUser(t, 'Host')
  ann = await seedUser(t, 'Ann')
  ben = await seedUser(t, 'Ben')
}, 120_000)
afterAll(async () => {
  await t?.close()
})

test('an empty database counts nothing', async () => {
  expect(await getPublicStats(t.db, T0)).toEqual({ gamesFinished: 0, venues: 0, provinces: 0 })
})

test('a game is finished from its end on, not before', async () => {
  const before = await finished(49)
  await game([ann, ben])
  expect(await finished(48.5)).toBe(before)
  expect(await getPublicStats(t.db, new Date(at(49).getTime() - 1))).toMatchObject({
    gamesFinished: before,
  })
  expect(await finished(49)).toBe(before + 1)
})

test('at least two people: nobody and one are not a game, the organiser counts when they play', async () => {
  expect(await adds(50, () => game([]))).toBe(0)
  expect(await adds(50, () => game([ann]))).toBe(0)
  expect(await adds(50, () => game([ann], { organiserPlays: true }))).toBe(1)
})

test('a game only people with the link see is a game too', async () => {
  const id = await game([ann, ben])
  const hide = () =>
    t.raw.execute(sql`update games set visibility = 'unlisted' where id = ${id}::uuid`)
  expect(await adds(50, hide)).toBe(0)
})

test('who left or did not come was not in it', async () => {
  const left = await game([ann, ben])
  expect(await adds(50, () => leaveGame(t.db, me(ben), left, T0))).toBe(-1)
  const missed = await game([ann, ben])
  const places = await t.raw.execute(
    sql`select id from game_places where game_id = ${missed}::uuid and user_id = ${ben}::uuid`,
  )
  const { id } = (places as unknown as { rows: { id: string }[] }).rows[0]!
  expect(await adds(50, () => markGameNoShow(t.db, me(host), missed, id, at(48.5)))).toBe(-1)
})

test('a cancelled game never counts', async () => {
  const id = await game([ann, ben])
  expect(await adds(50, () => cancelGame(t.db, me(host), id, {}, T0))).toBe(-1)
})

test('the sweeper, which writes that a game was played, changes nothing', async () => {
  expect(await adds(50, () => runGameSweep(t.db, { now: at(50) }))).toBe(0)
  expect(await finished(50)).toBeGreaterThan(0)
})

test('a match of two clubs: agreed, over, not called off, and by two people', async () => {
  const [a, b, both] = [
    await seedUser(t, 'Alpha'),
    await seedUser(t, 'Beta'),
    await seedUser(t, 'Both'),
  ]
  const A = await seedClub(t, 'Alpha FC', a)
  const B = await seedClub(t, 'Beta FC', b)
  for (const club of [A, B]) await seedMember(t, club, both)
  const match = async (byHost: string, byGuest: string | null) => {
    const host = ctxOf(A, byHost, 'admin')
    const d = await m.createMatchPost(
      t.db,
      host,
      {
        venueName: 'Pitch',
        startsAt: at(48).toISOString(),
        endsAt: at(49).toISOString(),
        pitchType: 'five_a_side',
        levelMin: 1,
        levelMax: 5,
        feeSplit: 'split_even',
        depositAmount: 0,
      },
      T0,
    )
    await m.openMatchPost(t.db, host, d.id, T0)
    if (byGuest) await m.acceptMatchPost(t.db, ctxOf(B, byGuest, 'admin'), d.shareToken, T0)
    return d.id
  }
  expect(await adds(50, () => match(a, null))).toBe(0)
  const before = [await finished(48.5), await finished(49)] as const
  const id = await match(a, b)
  expect(await finished(48.5)).toBe(before[0])
  expect(await finished(49)).toBe(before[1] + 1)
  const status = (to: string) => () =>
    t.raw.execute(sql`update match_posts set status = ${to}::match_status where id = ${id}::uuid`)
  expect(await adds(50, status('played'))).toBe(0)
  for (const off of ['cancelled_by_host', 'cancelled_by_guest', 'no_show_guest', 'voided']) {
    expect(await adds(50, status(off)), off).toBe(-1)
    expect(await adds(50, status('confirmed')), off).toBe(1)
  }
  expect(await adds(50, () => match(both, both))).toBe(0)
})

test('venues are those the map shows, and provinces those of the area list', async () => {
  const box = VenueSearchQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.8, maxLng: 106.7 })
  for (const n of [1, 2, 3, 4]) await seedVenue(t, `000000a${n}-0000-4000-8000-000000000000`)
  await t.raw.execute(sql`
    update venues set location = ST_SetSRID(ST_MakePoint(106.65, 10.75), 4326)::geography`)
  await t.raw.execute(
    sql`update venues set status = 'possibly_closed' where slug = 'seeded-000000a3'`,
  )
  await t.raw.execute(sql`
    update venues set merged_into_id = '000000a1-0000-4000-8000-000000000000'::uuid where slug = 'seeded-000000a4'`)
  await refreshVenueSearch(t.db, { kind: 'service', id: 'test' }, { all: true })
  await replaceMapAreas(t.db, {
    version: 'osm-a-f1',
    areas: [
      squareArea('79', { at: [10.7, 106.6], side: 0.3 }),
      squareArea('01', { at: [20.9, 105.7], side: 0.3, provinceId: 'ha-noi' }),
      squareArea('27000', { at: [10.7, 106.6] }),
    ],
  })
  const stats = await getPublicStats(t.db, T0)
  expect(stats).toMatchObject({ venues: 2, provinces: 2 })
  expect((await searchVenues(t.db, box)).items).toHaveLength(stats.venues)
})

test('the role that counts got the end and the two who agreed, and nothing else new', async () => {
  for (const read of [
    'select note from games',
    'select cancelled_at from games',
    'select note from match_posts',
  ]) {
    const err: unknown = await withPlayerStats(t.db, (tx) => tx.execute(sql.raw(read))).catch(
      (e: unknown) => e,
    )
    expect(String((err as { cause?: Error }).cause?.message), read).toMatch(/permission denied/)
  }
})
