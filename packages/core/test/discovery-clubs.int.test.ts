/**
 * Discovery for clubs against real Postgres (PGlite) with the real migrations and RLS:
 * open-match discovery (visibility, cut-off, window, distance, level compatibility,
 * blocks both ways), opponent suggestions with reason codes, discovery profiles and
 * blocks, and cross-club isolation of every exported discovery repository function.
 */
import {
  MapPlaceQuery,
  OpenMatchPinQuery,
  OpenMatchQuery,
  OpponentQuery,
  VenueSearchQuery,
  type MatchPostInput,
  type OpenMatchQuery as OpenMatchQueryInput,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ZodError } from 'zod'
import { withClub } from '../src/db/client'
import { DISCOVERY_CLUB_TABLES } from '../src/db/schema-discovery'
import { DiscoveryError } from '../src/discovery'
import * as repos from '../src/discovery/repository'
import { createMatchPost, openMatchPost } from '../src/matches/repository'
import { offsetM } from '../src/venue-truth/fixtures'
import {
  createTestDb,
  ctxOf,
  firstRow,
  seedClub,
  seedMember,
  seedUser,
  type TestDb,
} from './helpers/db'

const NOW = new Date('2026-12-01T03:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const C = { lat: 10.73, lng: 106.72 }
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const rowsOf = (result: unknown) => (result as { rows: unknown[] }).rows

let t: TestDb
type Club = { id: string; admin: string; member: string; name: string }
const clubs: Record<string, Club> = {}
const posts: Record<string, string> = {}

const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const member = (c: Club) => ctxOf(c.id, c.member, 'member')

async function club(key: string): Promise<Club> {
  const name = `${key[0]!.toUpperCase()}${key.slice(1)}`
  const a = await seedUser(t, `${name}Admin`)
  const m = await seedUser(t, `${name}Player`)
  const id = await seedClub(t, `${name} FC`, a)
  await seedMember(t, id, m)
  clubs[key] = { id, admin: a, member: m, name: `${name} FC` }
  return clubs[key]!
}

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueId: null,
  venueName: 'Test Pitch',
  venueLocation: offsetM(C, 1000, 0),
  startsAt: at(48).toISOString(),
  endsAt: at(49.5).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 3,
  feeSplit: 'split_even',
  pitchFee: 600_000,
  depositAmount: 0,
  lateCancelHours: 24,
  visibility: 'public',
  ...over,
})

async function openPost(c: Club, over: Partial<MatchPostInput> = {}, open = true) {
  const draft = await createMatchPost(t.db, admin(c), post(over), NOW)
  if (open) await openMatchPost(t.db, admin(c), draft.id, NOW)
  return draft.id
}

async function reputation(
  c: Club,
  r: Partial<{
    rating: number
    rd: number
    rated: number
    lastRatedAt: Date | null
    matches: number
    weightTotal: number
    weightNoShow: number
    weightLateCancel: number
    decayedAt: Date | null
  }>,
) {
  await t.raw.execute(sql`
    insert into team_reputations (club_id, rating, rating_deviation, rated_matches, last_rated_at,
      matches, weight_total, weight_no_show, weight_late_cancel, decayed_at)
    values (${c.id}, ${r.rating ?? 1500}, ${r.rd ?? 350}, ${r.rated ?? 0},
      ${r.lastRatedAt?.toISOString() ?? null}::timestamptz, ${r.matches ?? 0}, ${r.weightTotal ?? 0},
      ${r.weightNoShow ?? 0}, ${r.weightLateCancel ?? 0}, ${r.decayedAt?.toISOString() ?? null}::timestamptz)`)
}

async function profile(
  c: Club,
  northM: number,
  over: { discoverable?: boolean; pitchTypes?: NonNullable<MatchPostInput['pitchType']>[] } = {},
) {
  const home = offsetM(C, northM, 0)
  return repos.setDiscoveryProfile(t.db, admin(c), {
    discoverable: over.discoverable ?? true,
    home: { lat: home.lat, lng: home.lng },
    areaLabel: 'District 7',
    pitchTypes: over.pitchTypes ?? [],
  })
}

const discover = (viewer: Club | null, q: OpenMatchQueryInput = {}, now = NOW) =>
  repos.searchOpenMatches(t.db, viewer ? member(viewer) : null, OpenMatchQuery.parse(q), { now })

async function code(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  if (e instanceof DiscoveryError) return e.problemCode
  if (e instanceof ZodError) return 'validation_failed'
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code: unknown }).code)
  return 'no_error'
}

beforeAll(async () => {
  t = await createTestDb()
  for (const k of [
    'viewer',
    'near',
    'blocked',
    'blocker',
    'strong',
    'far',
    'hidden',
    'unreliable',
    'idle',
    'fresh',
  ]) {
    await club(k)
  }
  const C_ = clubs
  // Levels: viewer 1300 +- 100 -> bands 1..2.
  await reputation(C_.viewer!, {
    rating: 1300,
    rd: 50,
    rated: 10,
    lastRatedAt: at(-24),
    matches: 10,
    weightTotal: 10,
    decayedAt: at(-24),
  })
  await reputation(C_.near!, {
    rating: 1350,
    rd: 60,
    rated: 8,
    lastRatedAt: at(-48),
    matches: 6,
    weightTotal: 6,
    decayedAt: at(-48),
  })
  await reputation(C_.strong!, {
    rating: 2000,
    rd: 50,
    rated: 20,
    lastRatedAt: at(-24),
    matches: 20,
    weightTotal: 20,
    decayedAt: at(-24),
  })
  await reputation(C_.unreliable!, {
    rating: 1320,
    rd: 60,
    rated: 10,
    lastRatedAt: at(-24),
    matches: 10,
    weightTotal: 10,
    weightNoShow: 5,
    decayedAt: at(-24),
  })

  // Open posts.
  posts.near = await openPost(C_.near!)
  posts.nearHighBands = await openPost(C_.near!, {
    levelMin: 4,
    levelMax: 5,
    startsAt: at(50).toISOString(),
    endsAt: at(51).toISOString(),
  })
  posts.nearFive = await openPost(C_.near!, {
    pitchType: 'five_a_side',
    startsAt: at(52).toISOString(),
    endsAt: at(53).toISOString(),
  })
  posts.unlisted = await openPost(C_.near!, { visibility: 'unlisted' })
  posts.draft = await openPost(C_.near!, {}, false)
  // Opened earlier; now inside the 3 h accept cut-off (deadlines apply lazily, ADR 0024).
  posts.cutoff = await openPost(C_.near!, {
    startsAt: at(6).toISOString(),
    endsAt: at(7).toISOString(),
  })
  await t.raw.execute(
    sql`update match_posts set starts_at = ${at(2.5).toISOString()}::timestamptz, ends_at = ${at(4).toISOString()}::timestamptz where id = ${posts.cutoff}`,
  )
  posts.late = await openPost(C_.near!, {
    startsAt: at(24 * 20).toISOString(),
    endsAt: at(24 * 20 + 1).toISOString(),
  })
  posts.noLocation = await openPost(C_.near!, {
    venueLocation: null,
    startsAt: at(60).toISOString(),
    endsAt: at(61).toISOString(),
  })
  posts.blocked = await openPost(C_.blocked!)
  posts.blocker = await openPost(C_.blocker!)
  posts.strong = await openPost(C_.strong!, { levelMin: 1, levelMax: 5 })
  posts.far = await openPost(C_.far!, { venueLocation: offsetM(C, 40_000, 0) })
  posts.own = await openPost(C_.viewer!)

  await repos.blockClub(t.db, admin(C_.viewer!), C_.blocked!.id)
  await repos.blockClub(t.db, admin(C_.blocker!), C_.viewer!.id)

  // Profiles.
  await profile(C_.viewer!, 0)
  await profile(C_.near!, 1000)
  await profile(C_.blocked!, 2000)
  await profile(C_.blocker!, 2000)
  await profile(C_.strong!, 3000)
  await profile(C_.far!, 50_000)
  await profile(C_.hidden!, 1000, { discoverable: false })
  await profile(C_.unreliable!, 1500)
  await profile(C_.idle!, 2500)
  await t.raw.execute(
    sql`update club_discovery_profiles set updated_at = ${at(-300 * 24).toISOString()}::timestamptz where club_id = ${C_.idle!.id}`,
  )
  await profile(C_.fresh!, 4000, { pitchTypes: ['eleven_a_side'] })
  // Pin activity timestamps to the test clock (rows were written with the wall clock).
  await t.raw.execute(
    sql`update club_discovery_profiles set updated_at = ${at(-72).toISOString()}::timestamptz where club_id <> ${C_.idle!.id}`,
  )
  await t.raw.execute(sql`update match_posts set created_at = ${at(-1).toISOString()}::timestamptz`)
}, 180_000)

afterAll(async () => {
  await t.close()
})

const ids = (r: { items: { post: { id: string } }[] }) => r.items.map((i) => i.post.id)

describe('searchOpenMatches (anonymous)', () => {
  test('lists open public posts in the window after the cut-off, soonest first', async () => {
    const r = await discover(null, { level: 'any' })
    // Same kick-off: ties are broken by id, so compare the group as a set.
    const sameStart = [posts.near, posts.blocked, posts.blocker, posts.strong, posts.far, posts.own]
    expect([...ids(r).slice(0, 6)].sort()).toEqual([...sameStart].sort())
    expect(ids(r).slice(0, 6)).toEqual([...ids(r).slice(0, 6)].sort())
    expect(ids(r).slice(6)).toEqual([posts.nearHighBands, posts.nearFive, posts.noLocation])
    expect(r.viewerLevel).toBeNull()
    expect(r.items[0]!.levelFit).toBeNull()
    // Never: unlisted (link-only), drafts, inside the 3 h accept cut-off, outside the window.
    for (const p of [posts.unlisted, posts.draft, posts.cutoff, posts.late])
      expect(ids(r)).not.toContain(p)
    // The public view carries the share token needed to accept, never bank details.
    expect(r.items[0]!.post.shareToken).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    expect(JSON.stringify(r)).not.toMatch(/payee|accountNumber/)
  })

  test('near a point: within the radius, with distances; distance sort', async () => {
    const r = await discover(null, { lat: C.lat, lng: C.lng, radiusM: 5000, sort: 'distance' })
    expect(ids(r)).not.toContain(posts.far)
    expect(ids(r)).not.toContain(posts.noLocation)
    for (const i of r.items) expect(Math.abs(i.distanceM! - 1000)).toBeLessThan(30)
    const wide = await discover(null, { lat: C.lat, lng: C.lng, radiusM: 30_000, sort: 'distance' })
    expect(ids(wide)).not.toContain(posts.far)
    const all = await discover(null, { lat: C.lat, lng: C.lng, radiusM: 30_000 })
    expect(all.items.every((i) => i.distanceM !== null)).toBe(true)
  })

  test('time window and pitch type', async () => {
    const window = await discover(null, { from: at(49).toISOString(), to: at(51).toISOString() })
    expect(ids(window)).toEqual([posts.nearHighBands])
    expect(ids(await discover(null, { pitchType: 'five_a_side' }))).toEqual([posts.nearFive])
    const wide = await discover(null, { to: at(24 * 25).toISOString() })
    expect(ids(wide)).toContain(posts.late)
  })

  test('a post that passes its cut-off disappears as time moves on', async () => {
    const later = await discover(null, {}, at(46))
    expect(ids(later)).not.toContain(posts.near)
    expect(ids(later)).toContain(posts.nearHighBands)
  })

  test('pagination by kick-off and by distance matches one page', async () => {
    for (const q of [{}, { lat: C.lat, lng: C.lng, radiusM: 30_000, sort: 'distance' as const }]) {
      const all = await discover(null, q)
      const seen: string[] = []
      let cursor: string | undefined
      for (let i = 0; i < 20; i++) {
        const page = await discover(null, { ...q, limit: 2, cursor })
        seen.push(...ids(page))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
      expect(seen).toEqual(ids(all))
    }
  })

  test('refusals carry specific codes', async () => {
    expect(await code(discover(null, { lat: C.lat }))).toBe('invalid_location')
    expect(await code(discover(null, { sort: 'distance' }))).toBe('invalid_location')
    expect(await code(discover(null, { lat: C.lat, lng: C.lng, radiusM: 30_001 }))).toBe(
      'radius_too_large',
    )
    expect(
      await code(discover(null, { from: at(10).toISOString(), to: at(5).toISOString() })),
    ).toBe('invalid_time_window')
    expect(
      await code(discover(null, { from: at(-50).toISOString(), to: at(-10).toISOString() })),
    ).toBe('invalid_time_window')
    expect(await code(discover(null, { to: at(24 * 31).toISOString() }))).toBe(
      'time_window_too_large',
    )
    expect(await code(discover(null, { limit: 0 }))).toBe('validation_failed')
    expect(await code(discover(null, { limit: 51 }))).toBe('validation_failed')
    const first = await discover(null, { limit: 1 })
    expect(
      await code(discover(null, { limit: 1, pitchType: 'futsal', cursor: first.nextCursor! })),
    ).toBe('invalid_cursor')
  })
})

describe('searchOpenMatches (for a club)', () => {
  test('excludes its own posts and clubs blocked either way; compatible levels only', async () => {
    const r = await discover(clubs.viewer!)
    expect(ids(r)).toEqual(
      [posts.near, posts.far].sort().concat([posts.nearFive, posts.noLocation]),
    )
    expect(r.viewerLevel).toMatchObject({
      rating: 1300,
      deviation: 50,
      bandMin: 1,
      bandMax: 2,
      provisional: false,
    })
    // near and far start at the same time, so their order is by id: pick by id.
    const near = r.items.find((i) => i.post.id === posts.near)!
    expect(near.levelFit).toEqual({ declaredBands: true, ratings: true })
    expect(near.host.level).toMatchObject({ rating: 1350, bandMin: 1, bandMax: 3 })
    expect(near.host.reliability).toEqual({ matches: 6, noShowRate: 0, lowSample: false })
  })

  test('level=any keeps incompatible posts and says why they do not fit', async () => {
    const r = await discover(clubs.viewer!, { level: 'any' })
    expect(ids(r)).toContain(posts.strong)
    expect(ids(r)).toContain(posts.nearHighBands)
    expect(ids(r)).not.toContain(posts.own)
    expect(ids(r)).not.toContain(posts.blocked)
    expect(ids(r)).not.toContain(posts.blocker)
    const strong = r.items.find((i) => i.post.id === posts.strong)!
    expect(strong.levelFit).toEqual({ declaredBands: true, ratings: false })
    const high = r.items.find((i) => i.post.id === posts.nearHighBands)!
    expect(high.levelFit).toEqual({ declaredBands: false, ratings: true })
  })

  test('the blocked club no longer sees the blocker either, and unblocking restores it', async () => {
    expect(ids(await discover(clubs.blocked!, { level: 'any' }))).not.toContain(posts.own)
    expect(ids(await discover(clubs.blocker!, { level: 'any' }))).not.toContain(posts.own)
    await repos.unblockClub(t.db, admin(clubs.viewer!), clubs.blocked!.id)
    expect(ids(await discover(clubs.viewer!, { level: 'any' }))).toContain(posts.blocked)
    await repos.blockClub(t.db, admin(clubs.viewer!), clubs.blocked!.id)
  })

  test('a club with no rating is provisional and compatible with every band', async () => {
    const r = await discover(clubs.hidden!)
    expect(r.viewerLevel).toMatchObject({
      rating: 1500,
      deviation: 350,
      bandMin: 1,
      bandMax: 5,
      provisional: true,
    })
    expect(ids(r)).toContain(posts.strong)
  })

  test('an idle team grows uncertain (Glicko-2 deviation inflation)', async () => {
    const later = new Date(NOW.getTime() + 365 * DAY)
    const r = await repos.searchOpenMatches(
      t.db,
      member(clubs.viewer!),
      OpenMatchQuery.parse({ level: 'any', to: new Date(later.getTime() + DAY).toISOString() }),
      { now: later },
    )
    expect(r.viewerLevel!.deviation).toBeGreaterThan(50)
  })
})

describe('suggestOpponents', () => {
  const suggest = (c: Club, q = {}, now = NOW) =>
    repos.suggestOpponents(t.db, member(c), OpponentQuery.parse(q), { now })

  test('nearby, compatible, reliable and active clubs, best first, with reasons', async () => {
    const r = await suggest(clubs.viewer!)
    expect(r.items.map((i) => i.club.name)).toEqual(['Near FC', 'Fresh FC'])
    const near = r.items[0]!
    expect(near.reasons).toEqual(['level_match', 'nearby', 'reliable', 'recently_active'])
    expect(near.distanceM).toBe(1000)
    expect(near.areaLabel).toBe('District 7')
    // Newest of its last match, rating, profile change and open public post.
    expect(near.lastActiveOn).toBe(at(-1).toISOString().slice(0, 10))
    const fresh = r.items[1]!
    expect(fresh.reasons).toEqual(['nearby', 'recently_active'])
    expect(fresh.level.provisional).toBe(true)
    expect(near.score).toBeGreaterThan(fresh.score)
    // Home coordinates never leave the database.
    expect(JSON.stringify(r)).not.toMatch(/"lat"|"lng"|home/)
  })

  test('excludes: blocked either way, level mismatch, no-show teams, idle, far, not discoverable', async () => {
    const names = (await suggest(clubs.viewer!, { radiusM: 30_000 })).items.map((i) => i.club.name)
    for (const n of [
      'Blocked FC',
      'Blocker FC',
      'Strong FC',
      'Unreliable FC',
      'Idle FC',
      'Far FC',
      'Hidden FC',
      'Viewer FC',
    ]) {
      expect(names).not.toContain(n)
    }
  })

  test('radius and pitch type narrow the candidates', async () => {
    expect((await suggest(clubs.viewer!, { radiusM: 2000 })).items.map((i) => i.club.name)).toEqual(
      ['Near FC'],
    )
    expect(
      (await suggest(clubs.viewer!, { pitchType: 'five_a_side' })).items.map((i) => i.club.name),
    ).toEqual(['Near FC'])
    expect(
      (await suggest(clubs.viewer!, { pitchType: 'eleven_a_side' })).items.map((i) => i.club.name),
    ).toEqual(['Near FC', 'Fresh FC'])
    expect((await suggest(clubs.viewer!, { limit: 1 })).items).toHaveLength(1)
  })

  test('refusals: no profile, radius too large or too small, bad limit', async () => {
    const lonely = await club('lonely')
    expect(await code(suggest(lonely))).toBe('discovery_profile_required')
    expect(await code(suggest(clubs.viewer!, { radiusM: 30_001 }))).toBe('radius_too_large')
    expect(await code(suggest(clubs.viewer!, { radiusM: 10 }))).toBe('invalid_location')
    expect(await code(suggest(clubs.viewer!, { limit: 21 }))).toBe('validation_failed')
  })
})

describe('discovery profiles', () => {
  test('admins set, members read; replacing is idempotent', async () => {
    const p = await repos.getDiscoveryProfile(t.db, member(clubs.near!))
    expect(p).toMatchObject({
      clubId: clubs.near!.id,
      discoverable: true,
      areaLabel: 'District 7',
      pitchTypes: [],
    })
    const again = await profile(clubs.near!, 1000)
    expect(again.home).toEqual(p.home)
    expect(
      await code(
        repos.setDiscoveryProfile(t.db, member(clubs.near!), { discoverable: false, home: C }),
      ),
    ).toBe('forbidden')
    expect(
      await code(
        repos.setDiscoveryProfile(t.db, admin(clubs.near!), {
          discoverable: true,
          home: { lat: 91, lng: 0 },
        }),
      ),
    ).toBe('validation_failed')
    expect(await code(repos.getDiscoveryProfile(t.db, member(clubs.lonely!)))).toBe('not_found')
  })

  test('pitch types are de-duplicated and sorted', async () => {
    const p = await repos.setDiscoveryProfile(t.db, admin(clubs.fresh!), {
      discoverable: true,
      home: offsetM(C, 4000, 0),
      pitchTypes: ['eleven_a_side', 'five_a_side', 'eleven_a_side'],
    })
    expect(p.pitchTypes).toEqual(['eleven_a_side', 'five_a_side'])
    await profile(clubs.fresh!, 4000, { pitchTypes: ['eleven_a_side'] })
  })

  test('RLS: another club cannot read a hidden profile, nor change any profile', async () => {
    const seen = await withClub(t.db, admin(clubs.near!), async (tx) =>
      rowsOf(
        await tx.execute(
          sql`select club_id from club_discovery_profiles where club_id = ${clubs.hidden!.id}`,
        ),
      ),
    )
    expect(seen).toEqual([])
    const changed = await withClub(t.db, admin(clubs.near!), async (tx) =>
      rowsOf(
        await tx.execute(
          sql`update club_discovery_profiles set area_label = 'x' where club_id <> ${clubs.near!.id} returning club_id`,
        ),
      ),
    )
    expect(changed).toEqual([])
    await expect(
      withClub(t.db, admin(clubs.near!), (tx) =>
        tx.execute(
          sql`insert into club_discovery_profiles (club_id, home_location) values (${clubs.lonely!.id}, ST_MakePoint(1, 1)::geography)`,
        ),
      ),
    ).rejects.toThrow()
  })
})

describe('club blocks', () => {
  test('block is idempotent and lists outbound blocks only', async () => {
    const first = await repos.blockClub(t.db, admin(clubs.near!), clubs.far!.id)
    const second = await repos.blockClub(t.db, admin(clubs.near!), clubs.far!.id)
    expect(second).toEqual(first)
    expect(first.blockedClubName).toBe('Far FC')
    expect(
      (await repos.listClubBlocks(t.db, admin(clubs.near!))).map((b) => b.blockedClubId),
    ).toEqual([clubs.far!.id])
    // The blocked club does not learn about it from its own list.
    expect(
      (await repos.listClubBlocks(t.db, admin(clubs.far!))).map((b) => b.blockedClubId),
    ).toEqual([])
    expect(await repos.unblockClub(t.db, admin(clubs.near!), clubs.far!.id)).toBe(true)
    expect(await repos.unblockClub(t.db, admin(clubs.near!), clubs.far!.id)).toBe(false)
  })

  test('two simultaneous blocks produce one row', async () => {
    await Promise.all([
      repos.blockClub(t.db, admin(clubs.idle!), clubs.far!.id),
      repos.blockClub(t.db, admin(clubs.idle!), clubs.far!.id),
    ])
    const n = firstRow<{ n: number }>(
      await t.raw.execute(
        sql`select count(*)::int as n from club_blocks where club_id = ${clubs.idle!.id}`,
      ),
    ).n
    expect(n).toBe(1)
  })

  test('refusals', async () => {
    expect(await code(repos.blockClub(t.db, admin(clubs.near!), clubs.near!.id))).toBe(
      'cannot_block_self',
    )
    expect(await code(repos.blockClub(t.db, member(clubs.near!), clubs.far!.id))).toBe('forbidden')
    expect(await code(repos.listClubBlocks(t.db, member(clubs.near!)))).toBe('forbidden')
    expect(await code(repos.unblockClub(t.db, member(clubs.near!), clubs.far!.id))).toBe(
      'forbidden',
    )
    expect(await code(repos.blockClub(t.db, admin(clubs.near!), 'nope'))).toBe('not_found')
    expect(
      await code(repos.blockClub(t.db, admin(clubs.near!), '00000000-0000-4000-8000-000000000000')),
    ).toBe('not_found')
  })

  test('RLS: the blocked club can see the row naming it but cannot remove or forge blocks', async () => {
    const asBlocked = (q: ReturnType<typeof sql>) =>
      withClub(t.db, admin(clubs.viewer!), async (tx) => rowsOf(await tx.execute(q)))
    expect(
      await asBlocked(sql`select club_id from club_blocks where club_id = ${clubs.blocker!.id}`),
    ).toHaveLength(1)
    expect(
      await asBlocked(
        sql`delete from club_blocks where club_id = ${clubs.blocker!.id} returning club_id`,
      ),
    ).toEqual([])
    await expect(
      asBlocked(
        sql`insert into club_blocks (club_id, blocked_club_id) values (${clubs.blocker!.id}, ${clubs.near!.id})`,
      ),
    ).rejects.toThrow()
    // A third club sees neither direction.
    const third = await withClub(t.db, admin(clubs.near!), async (tx) =>
      rowsOf(
        await tx.execute(
          sql`select club_id from club_blocks where club_id in (${clubs.blocker!.id}, ${clubs.viewer!.id})`,
        ),
      ),
    )
    expect(third).toEqual([])
  })
})

/**
 * Club A (near) aimed at club B (viewer). Every exported discovery repository function
 * has a case; the meta-test fails when one is added without a case.
 */
describe('cross-club isolation', () => {
  let before: string
  const snapshot = async () => {
    const out: unknown[] = []
    for (const table of DISCOVERY_CLUB_TABLES) {
      out.push(
        (
          await t.raw.execute(
            sql.raw(`select * from ${table} where club_id = '${clubs.viewer!.id}' order by 1, 2`),
          )
        ).rows,
      )
    }
    return JSON.stringify(out)
  }
  const A = () => clubs.near!
  const B = () => clubs.viewer!

  const cases: Record<keyof typeof repos, () => Promise<void>> = {
    searchVenues: async () => {
      // Global read model: no club data at all (the public role reads venue_search only).
      const r = await repos.searchVenues(t.db, VenueSearchQuery.parse({ lat: C.lat, lng: C.lng }), {
        now: NOW,
      })
      expect(r.items).toEqual([])
    },
    refreshVenueSearch: async () => {
      // Global; runs as scm_venue_writer, which has no grant on club tables.
      expect(await repos.refreshVenueSearch(t.db, { kind: 'service', id: 'test' })).toMatchObject({
        upserted: 0,
      })
    },
    searchOpenMatches: async () => {
      const r = await repos.searchOpenMatches(
        t.db,
        member(A()),
        OpenMatchQuery.parse({ level: 'any', to: at(24 * 25).toISOString() }),
        { now: NOW },
      )
      // B's own public post is visible (public by design) but nothing B kept private is.
      expect(ids(r)).not.toContain(posts.unlisted)
      expect(ids(r)).not.toContain(posts.draft)
      expect(ids(r)).toContain(posts.own)
    },
    searchOpenMatchPins: async () => {
      const box = {
        minLat: C.lat - 0.2,
        minLng: C.lng - 0.2,
        maxLat: C.lat + 0.2,
        maxLng: C.lng + 0.2,
      }
      const r = await repos.searchOpenMatchPins(
        t.db,
        member(A()),
        OpenMatchPinQuery.parse({ ...box, level: 'any', to: at(24 * 25).toISOString() }),
        { now: NOW },
      )
      const next = r.pins.map((p) => p.next.postId)
      expect(next).not.toContain(posts.unlisted)
      expect(next).not.toContain(posts.draft)
      // Counts never include B's unlisted or draft posts either: every pin's count matches
      // the open list for the same box.
      const list = await repos.searchOpenMatches(
        t.db,
        member(A()),
        OpenMatchQuery.parse({ ...box, level: 'any', to: at(24 * 25).toISOString(), limit: 50 }),
        { now: NOW },
      )
      expect(r.pins.reduce((n, p) => n + p.count, 0)).toBe(list.items.length)
    },
    searchMapPlaces: async () => {
      // Public read models only (wards, venue_search): nothing of any club.
      const r = await repos.searchMapPlaces(t.db, MapPlaceQuery.parse({ q: 'fc', ...C }))
      expect(JSON.stringify(r)).not.toContain(B().id)
    },
    listMapWards: async () => {
      expect(JSON.stringify(await repos.listMapWards(t.db))).not.toContain(B().id)
    },
    suggestOpponents: async () => {
      const r = await repos.suggestOpponents(t.db, member(A()), OpponentQuery.parse({}), {
        now: NOW,
      })
      expect(r.items.map((i) => i.club.id)).not.toContain(clubs.hidden!.id)
      expect(JSON.stringify(r)).not.toMatch(/"lat"|"lng"/)
    },
    getDiscoveryProfile: async () => {
      expect((await repos.getDiscoveryProfile(t.db, member(A()))).clubId).toBe(A().id)
    },
    setDiscoveryProfile: async () => {
      const p = await repos.setDiscoveryProfile(t.db, admin(A()), {
        discoverable: true,
        home: offsetM(C, 1000, 0),
        areaLabel: 'District 7',
      })
      expect(p.clubId).toBe(A().id)
    },
    listClubBlocks: async () => {
      const list = await repos.listClubBlocks(t.db, admin(A()))
      expect(list.map((b) => b.blockedClubId)).not.toContain(clubs.blocked!.id)
    },
    blockClub: async () => {
      await repos.blockClub(t.db, admin(A()), B().id)
      const n = firstRow<{ n: number }>(
        await t.raw.execute(
          sql`select count(*)::int as n from club_blocks where club_id = ${B().id} and blocked_club_id = ${A().id}`,
        ),
      ).n
      expect(n).toBe(0)
      await repos.unblockClub(t.db, admin(A()), B().id)
    },
    unblockClub: async () => {
      // A cannot lift B's block of another club.
      expect(await repos.unblockClub(t.db, admin(A()), clubs.blocked!.id)).toBe(false)
    },
  }

  test('every exported discovery repository function has a case', () => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(repos).sort())
  })

  test('club A cannot read or change club B data through any function', async () => {
    before = await snapshot()
    for (const [name, run] of Object.entries(cases)) {
      try {
        await run()
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`)
      }
    }
    expect(await snapshot()).toBe(before)
  })
})
