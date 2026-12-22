/**
 * Host reliability on match and game reads (ADR 0057): counted from finished history the reader
 * may not read, compact on every read, and nothing but counts through the scm_host_stats role.
 */
import { GamePinQuery, OpenFeedQuery, OpenMatchQuery, type MatchPostInput } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub, withUser } from '../src/db/client'
import { matchPosts } from '../src/db/schema-matches'
import { settlementWaivers } from '../src/db/schema-settlement'
import { searchOpenMatches } from '../src/discovery/repository'
import * as g from '../src/games'
import { clubHostRecords, organiserHostRecords } from '../src/host-reliability/repository'
import * as m from '../src/matches/repository'
import { createTestDb, ctxOf, seedClub, seedUser, seedVenue, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T03:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const VENUE = '0197a000-0000-7000-8000-000000000001'

type Club = { id: string; admin: string }
let steady: Club
let flaky: Club
let fresh: Club
let guest: Club
let viewer: string

async function club(name: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  return { id: await seedClub(t, `${name} FC`, admin), admin }
}
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueName: 'Pitch 3',
  venueAddress: '12 Le Loi, Quan Phu Nhuan, TP.HCM',
  startsAt: at(72).toISOString(),
  endsAt: at(74).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 0,
  visibility: 'public',
  ...over,
})

type Status = (typeof matchPosts.$inferSelect)['status']

/** A finished match written as the owner; `closedBefore` is hours between closing and kick-off. */
async function past(
  host: Club,
  status: Status,
  opts: {
    closedBefore?: number
    guest?: Club | null
    waiver?: 'weather' | 'mutual_agreement'
  } = {},
) {
  const startsAt = at(-240)
  const guestClubId = opts.guest === null ? null : (opts.guest ?? guest).id
  const [row] = await t.raw
    .insert(matchPosts)
    .values({
      clubId: host.id,
      hostClubName: 'Host',
      status,
      shareToken: crypto.randomUUID(),
      venueName: 'Pitch',
      startsAt,
      endsAt: at(-238),
      pitchType: 'seven_a_side',
      levelMin: 1,
      levelMax: 5,
      feeSplit: 'split_even',
      guestClubId,
      closedAt: new Date(startsAt.getTime() - (opts.closedBefore ?? -2) * H),
    })
    .returning({ id: matchPosts.id })
  if (opts.waiver) {
    await t.raw.insert(settlementWaivers).values({
      matchId: row!.id,
      hostClubId: host.id,
      guestClubId: guestClubId!,
      proposedBy: 'host',
      reason: opts.waiver,
      status: 'accepted',
      proposedAt: startsAt,
      answeredAt: startsAt,
    })
  }
}

async function publish(c: Club, over: Partial<MatchPostInput> = {}) {
  const p = await m.createMatchPost(t.db, admin(c), post(over), T0)
  return m.openMatchPost(t.db, admin(c), p.id, T0)
}

const session = (over: Record<string, unknown> = {}) => ({
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  venueLocation: { lat: 10.78, lng: 106.7 },
  startsAt: at(48).toISOString(),
  endsAt: at(50).toISOString(),
  capacity: 4,
  ...over,
})

beforeAll(async () => {
  t = await createTestDb()
  ;[steady, flaky, fresh, guest] = [
    await club('Steady'),
    await club('Flaky'),
    await club('Fresh'),
    await club('Guest'),
  ]
  viewer = await seedUser(t, 'Viewer')
}, 120_000)

afterAll(async () => {
  await t?.close()
})

describe('clubs', () => {
  test('counts what the host was committed to, and nothing else', async () => {
    for (const s of ['played', 'played', 'no_show_guest'] as const) await past(steady, s)
    // None of these is the host letting anyone down.
    await past(steady, 'cancelled_by_guest', { closedBefore: 2 })
    await past(steady, 'expired')
    await past(steady, 'voided')
    await past(steady, 'cancelled_by_host', { guest: null, closedBefore: 2 })
    await past(steady, 'cancelled_by_host', { closedBefore: 2, waiver: 'weather' })
    // As a guest elsewhere: not a host record.
    await past(guest, 'cancelled_by_host', { guest: steady, closedBefore: 2 })

    for (let i = 0; i < 6; i++) await past(flaky, 'played')
    await past(flaky, 'cancelled_by_host', { closedBefore: 48 })
    await past(flaky, 'cancelled_by_host', { closedBefore: 24 })
    // Waiving the money by mutual agreement does not clear the record.
    await past(flaky, 'cancelled_by_host', { closedBefore: 23, waiver: 'mutual_agreement' })
    await past(flaky, 'no_show_host')

    await past(fresh, 'played')

    const r = await withUser(t.db, { userId: viewer }, (tx) =>
      clubHostRecords(tx, [steady.id, flaky.id, fresh.id, steady.id]),
    )
    expect(r.get(steady.id)).toEqual({ kept: 3, cancelled: 0, lateCancelled: 0, noShows: 0 })
    expect(r.get(flaky.id)).toEqual({ kept: 6, cancelled: 3, lateCancelled: 1, noShows: 1 })
    expect(r.get(fresh.id)).toEqual({ kept: 1, cancelled: 0, lateCancelled: 0, noShows: 0 })
  })

  test('is on the open feeds, the share link and the club views, with the district', async () => {
    await seedVenue(t, VENUE)
    await t.raw.execute(sql`update venues set publishable = true where id = ${VENUE}`)
    await t.raw
      .execute(sql`insert into venue_facts (venue_id, field, fact_key, value, confidence, supporting_sources)
      values (${VENUE}, 'address', '', ${JSON.stringify('5 QL13, TP. Thu Duc, TP.HCM')}::jsonb, 0.9, 1)`)
    const a = await publish(steady)
    const b = await publish(flaky, { venueId: VENUE, venueAddress: null })
    const c = await publish(fresh, { venueAddress: 'Behind the market' })

    const want = {
      [a.id]: [{ kind: 'never_cancelled', hosted: 3 }, 'Phu Nhuan'],
      [b.id]: [{ kind: 'rate', percent: 60, hosted: 10 }, 'Thu Duc'],
      [c.id]: [{ kind: 'new' }, null],
    }
    const seen = (
      posts: { id: string; hostReliability: unknown; venue: { district: unknown } }[],
    ) => Object.fromEntries(posts.map((p) => [p.id, [p.hostReliability, p.venue.district]]))

    const q = OpenMatchQuery.parse({ level: 'any' })
    const anonymous = await searchOpenMatches(t.db, null, q, { now: T0 })
    expect(seen(anonymous.items.map((i) => i.post))).toEqual(want)
    const forClub = await searchOpenMatches(t.db, admin(guest), q, { now: T0 })
    expect(seen(forClub.items.map((i) => i.post))).toEqual(want)
    expect(seen(await m.listOpenMatchPosts(t.db, admin(guest), T0))).toEqual(want)
    const link = await m.getMatchPostByShareToken(t.db, b.shareToken, T0)
    expect(seen([link])).toEqual({ [b.id]: want[b.id] })
    const own = await m.listClubMatches(t.db, admin(flaky), 'active', T0)
    expect(seen(own)).toEqual({ [b.id]: want[b.id] })
  })

  test('a cancellation shows on the next read', async () => {
    const p = await publish(steady)
    await m.acceptMatchPost(t.db, admin(guest), p.shareToken, at(1))
    const v = await m.cancelMatch(t.db, admin(steady), p.id, at(60))
    expect(v.hostReliability).toEqual({ kind: 'rate', percent: 75, hosted: 4 })
  })
})

describe('organisers', () => {
  test('games count once someone else had a place; emptying the line-up hides nothing', async () => {
    const org = { userId: await seedUser(t, 'Organiser') }
    const p1 = { userId: await seedUser(t, 'P1') }
    const played = async (join: boolean) => {
      const x = await g.createGame(t.db, org, session({ organiserPlays: true }), T0)
      if (join) await g.joinGame(t.db, p1, x.id, {}, T0)
      return x
    }
    for (const join of [true, true, true, false]) await played(join)
    await g.runGameSweep(t.db, { now: at(51) })
    const records = () =>
      withUser(t.db, { userId: viewer }, (tx) => organiserHostRecords(tx, [org.userId]))
    expect((await records()).get(org.userId)).toEqual({
      kept: 3,
      cancelled: 0,
      lateCancelled: 0,
      noShows: 0,
    })

    const open = await g.createGame(
      t.db,
      org,
      session({ startsAt: at(120).toISOString(), endsAt: at(122).toISOString() }),
      at(51),
    )
    const feed = await g.searchOpenFeed(
      t.db,
      null,
      OpenFeedQuery.parse({ format: 'open_session' }),
      {
        now: at(52),
      },
    )
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      game: { game: { hostReliability: { kind: 'never_cancelled', hosted: 3 } } },
    })
    const pins = await g.searchOpenGamePins(
      t.db,
      GamePinQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }),
      { now: at(52) },
    )
    expect(pins.pins.map((p) => p.district)).toEqual([null])

    // Nobody joined: cancelling lets nobody down.
    await g.cancelGame(t.db, org, open.id, {}, at(52))
    expect((await records()).get(org.userId)!.cancelled).toBe(0)

    const next = await g.createGame(
      t.db,
      org,
      session({ startsAt: at(120).toISOString(), endsAt: at(122).toISOString() }),
      at(52),
    )
    const joined = await g.joinGame(t.db, p1, next.id, {}, at(53))
    await g.removeGamePlace(t.db, org, next.id, joined.myPlace!.id, at(110))
    const v = await g.cancelGame(t.db, org, next.id, {}, at(111))
    expect(v.hostReliability).toEqual({ kind: 'rate', percent: 75, hosted: 4 })
    expect((await records()).get(org.userId)).toMatchObject({ cancelled: 1, lateCancelled: 1 })
  })
})

describe('access', () => {
  test('the transaction is back in the scm_app role, still blind to the history', async () => {
    const rows = await withClub(t.db, admin(guest), async (tx) => {
      await clubHostRecords(tx, [flaky.id])
      return tx.execute(sql`select current_user as u,
        (select count(*)::int from match_posts where club_id = ${fresh.id} and status = 'played'
          and guest_club_id <> ${guest.id}) as n`)
    })
    expect((rows as unknown as { rows: unknown[] }).rows ?? rows).toMatchObject([
      { u: 'scm_app', n: 0 },
    ])
    const outsider = await withUser(t.db, { userId: viewer }, (tx) =>
      tx
        .select()
        .from(matchPosts)
        .where(sql`status = 'played'`),
    )
    expect(outsider).toEqual([])
  })

  test.each([
    'select host_club_name from match_posts',
    'select note from games',
    'select user_id from game_places',
    'select name from users',
    "update match_posts set status = 'played'",
    'delete from games',
  ])('scm_host_stats may not: %s', async (statement) => {
    await expect(
      t.db.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_host_stats`)
        await tx.execute(sql.raw(statement))
      }),
    ).rejects.toMatchObject({ cause: { code: '42501' } })
  })
})
