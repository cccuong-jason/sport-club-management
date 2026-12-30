/**
 * Wards played (ADR 0075): only games that took place with the person there count, in the ward the
 * venue stands in, and nobody reads anybody else's.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { replaceMapAreas } from '../src/areas'
import { withUser } from '../src/db/client'
import {
  cancelGame,
  createGame,
  getGame,
  joinGame,
  markGameNoShow,
  runGameSweep,
} from '../src/games'
import * as m from '../src/matches/repository'
import { answerOpponentRoster, submitMatchRoster } from '../src/player-card'
import { withPlayerStats } from '../src/player-card/repository/tx'
import { getPlayedWards, listPlayedGames, loadPlayedWards } from '../src/played-wards'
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

const HCMC = { lat: 10.75, lng: 106.65 } // 27000
const NEXT = { lat: 10.75, lng: 106.75 } // 27001
const HANOI = { lat: 20.95, lng: 105.75 } // 00100
const SEA = { lat: 9, lng: 109 }
const VENUE = '000000a1-0000-4000-8000-000000000000'
const MERGED = '000000a2-0000-4000-8000-000000000000'

let host: string
let player: string
let stranger: string

type Place = { venueLocation?: { lat: number; lng: number }; venueId?: string }
let hour = 24
/** One game of `host`; `player` takes a place unless told otherwise. */
async function game(place: Place, join = true) {
  hour += 3
  const g = await createGame(
    t.db,
    me(host),
    {
      sport: 'badminton',
      format: 'open_session',
      venueName: `Hall ${hour}`,
      ...place,
      startsAt: at(hour).toISOString(),
      endsAt: at(hour + 1).toISOString(),
      capacity: 6,
    },
    T0,
  )
  if (join) await joinGame(t.db, me(player), g.id, {}, T0)
  return { id: g.id, hour }
}
const placeVenue = (id: string, p: { lat: number; lng: number }, mergedInto?: string) =>
  t.raw.execute(sql`
    update venues set location = ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography,
      merged_into_id = ${mergedInto ?? null}::uuid where id = ${id}::uuid`)

beforeAll(async () => {
  t = await createTestDb()
  await replaceMapAreas(t.db, {
    version: 'osm-a-f1',
    areas: [
      squareArea('79', { at: [10.7, 106.6], side: 0.3 }),
      squareArea('01', { at: [20.9, 105.7], side: 0.3, provinceId: 'ha-noi' }),
      squareArea('27000', { at: [10.7, 106.6] }),
      squareArea('27001', { at: [10.7, 106.7] }),
      squareArea('00100', { at: [20.9, 105.7], provinceId: 'ha-noi' }),
    ],
  })
  host = await seedUser(t, 'Host')
  player = await seedUser(t, 'Player')
  stranger = await seedUser(t, 'Stranger')
  for (const id of [VENUE, MERGED]) await seedVenue(t, id)
  await placeVenue(VENUE, NEXT)
  // Its own position is in another ward: the canonical venue decides.
  await placeVenue(MERGED, HANOI, VENUE)
}, 120_000)
afterAll(async () => {
  await t?.close()
})

describe('games', () => {
  test('counts what was played, by ward, in every province', async () => {
    await game({ venueLocation: HCMC })
    await game({ venueLocation: HCMC })
    await game({ venueLocation: HANOI })
    await game({ venueId: VENUE })
    await game({ venueId: MERGED })
    await game({ venueLocation: SEA })
    await game({})
    // Not played: did not come, cancelled, never joined, still ahead.
    const missed = await game({ venueLocation: HANOI })
    const place = (await getGame(t.db, me(host), missed.id)).places.find((p) => !p.isOrganiser)!
    await markGameNoShow(t.db, me(host), missed.id, place.id, at(missed.hour + 0.5))
    const off = await game({ venueLocation: HANOI })
    await cancelGame(t.db, me(host), off.id, {}, T0)
    await game({ venueLocation: HANOI }, false)
    const end = hour + 2
    hour += 100
    await game({ venueLocation: HANOI })
    await runGameSweep(t.db, { now: at(end) })

    const mine = await getPlayedWards(t.db, me(player))
    expect(mine.wards.map((w) => [w.code, w.provinceId, w.games])).toEqual([
      ['27000', 'ho-chi-minh-city', 2],
      ['27001', 'ho-chi-minh-city', 2],
      ['00100', 'ha-noi', 1],
    ])
    expect([mine.games, mine.withoutWard]).toEqual([7, 2])
    expect(mine.wards[0]).toMatchObject({ name: 'Ward 27000', mark: { width: 100 } })
  })

  test('the count for other code says the same, inside its transaction', async () => {
    expect(await withPlayerStats(t.db, (tx) => loadPlayedWards(tx, player))).toEqual({
      wards: [
        { wardId: '27000', games: 2 },
        { wardId: '27001', games: 2 },
        { wardId: '00100', games: 1 },
      ],
      withoutWard: 2,
    })
  })

  test('the games of one ward, latest first; those without a ward apart', async () => {
    const list = await listPlayedGames(t.db, me(player), { ward: '27000' })
    expect(list.items).toHaveLength(2)
    expect(list.items[0]!.startsAt > list.items[1]!.startsAt).toBe(true)
    expect(list.items[0]).toMatchObject({ kind: 'game', clubId: null, sport: 'badminton' })
    expect(list.more).toBe(false)
    expect((await listPlayedGames(t.db, me(player), { ward: 'none' })).items).toHaveLength(2)
    expect((await listPlayedGames(t.db, me(player), { ward: '99999' })).items).toEqual([])
    await expect(
      listPlayedGames(t.db, me(player), { ward: "27000' or 1=1" }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

test('nobody else: a stranger has none, and the app role cannot read what the count reads', async () => {
  expect(await getPlayedWards(t.db, me(stranger))).toEqual({ wards: [], games: 0, withoutWard: 0 })
  expect((await listPlayedGames(t.db, me(stranger), { ward: '27000' })).items).toEqual([])
  // As the app, a stranger does not see who had a place in these games.
  const seen = await withUser(t.db, me(stranger), (tx) =>
    tx.execute(sql`select 1 from game_places where user_id = ${player}::uuid`),
  )
  expect((seen as unknown as { rows: unknown[] }).rows).toEqual([])
})

test('the stats role got no more than the count needs', async () => {
  for (const read of [
    'select note from games',
    'select payee_account_number from match_posts',
    'select display_name from venues',
    'select name from map_areas',
  ]) {
    const err: unknown = await withPlayerStats(t.db, (tx) => tx.execute(sql.raw(read))).catch(
      (e: unknown) => e,
    )
    expect(String((err as { cause?: Error }).cause?.message), read).toMatch(/permission denied/)
  }
})

describe('club matches', () => {
  test('a confirmed roster decides, not an answer or a roster nobody confirmed', async () => {
    const side = async (name: string) => {
      const admin = await seedUser(t, `${name}Admin`)
      const id = await seedClub(t, `${name} FC`, admin)
      const players = [admin]
      for (let i = 1; i < 6; i++) {
        const u = await seedUser(t, `${name}P${i}`)
        await seedMember(t, id, u)
        players.push(u)
      }
      return { ctx: ctxOf(id, admin, 'admin'), players }
    }
    const [A, B] = [await side('Alpha'), await side('Beta')]
    const d = await m.createMatchPost(
      t.db,
      A.ctx,
      {
        venueName: 'Pitch',
        venueLocation: HANOI,
        startsAt: at(500).toISOString(),
        endsAt: at(501.5).toISOString(),
        pitchType: 'five_a_side',
        levelMin: 1,
        levelMax: 5,
        feeSplit: 'split_even',
        depositAmount: 0,
      },
      at(400),
    )
    await m.openMatchPost(t.db, A.ctx, d.id, at(400))
    await m.acceptMatchPost(t.db, B.ctx, d.shareToken, at(401))
    const score = { outcome: 'played' as const, hostScore: 3, guestScore: 1 }
    await m.reportMatchResult(t.db, A.ctx, d.id, score, at(502))
    await m.reportMatchResult(t.db, B.ctx, d.id, score, at(502.5))
    const absent = A.players[5]!
    const entries = (players: string[]) =>
      players.map((userId) => ({
        userId,
        attendance: userId === absent ? ('no_show' as const) : ('played' as const),
      }))
    await submitMatchRoster(t.db, A.ctx, d.id, { entries: entries(A.players) }, at(503))
    await submitMatchRoster(t.db, B.ctx, d.id, { entries: entries(B.players) }, at(503))
    const wards = async (u: string) => (await getPlayedWards(t.db, me(u))).wards.map((w) => w.code)
    expect(await wards(A.players[1]!)).toEqual([])

    await answerOpponentRoster(t.db, B.ctx, d.id, { action: 'confirm', version: 1 }, at(504))
    expect(await wards(A.players[1]!)).toEqual(['00100'])
    expect(await wards(absent)).toEqual([])
    expect(await wards(B.players[1]!)).toEqual([])
    const [item] = (await listPlayedGames(t.db, me(A.players[1]!), { ward: '00100' })).items
    expect(item).toMatchObject({ kind: 'match', id: d.id, clubId: A.ctx.clubId })
    // Leaving the club does not undo having played.
    await t.raw.execute(sql`delete from club_members where user_id = ${A.players[1]!}::uuid`)
    expect(await wards(A.players[1]!)).toEqual(['00100'])
  })
})

test('without outlines every game is without a ward, none is lost', async () => {
  await replaceMapAreas(t.db, { version: 'names-f1', areas: [] })
  expect(await getPlayedWards(t.db, me(player))).toEqual({ wards: [], games: 7, withoutWard: 7 })
})
