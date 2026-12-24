/**
 * Map pins for open games (ADR 0055) against PGlite with the real migrations and RLS: the box
 * rules, one pin per place (directory venue or rounded free-text position), counts per sport,
 * the next game, the level-fit flag, posts without a position, the open-match box search and
 * keyset pagination. Cross-club isolation is in discovery-clubs.int.test.ts.
 */
import {
  MapPlaceQuery,
  OpenMatchPinQuery,
  OpenMatchQuery,
  type MatchPostInput,
  type OpenMatchPinQuery as PinQueryInput,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { DiscoveryError } from '../src/discovery'
import * as repos from '../src/discovery/repository'
import { ingestCandidate } from '../src/venue-truth/repository'
import { createMatchPost, openMatchPost } from '../src/matches/repository'
import { offsetM } from '../src/venue-truth/fixtures'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-01T03:00:00Z')
const HOUR = 3_600_000
const C = { lat: 10.78, lng: 106.7 }
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const BOX = {
  minLat: C.lat - 0.05,
  minLng: C.lng - 0.05,
  maxLat: C.lat + 0.05,
  maxLng: C.lng + 0.05,
}

let t: TestDb
let venueId: string
type Club = { id: string; admin: string }
const clubs: Record<string, Club> = {}
const posts: Record<string, string> = {}

async function club(key: string): Promise<Club> {
  const a = await seedUser(t, `Pins${key}Admin`)
  const id = await seedClub(t, `Pins ${key} FC`, a)
  clubs[key] = { id, admin: a }
  return clubs[key]!
}

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueId: null,
  venueName: 'Free Text Pitch',
  venueLocation: offsetM(C, 500, 0),
  startsAt: at(48).toISOString(),
  endsAt: at(49.5).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 2,
  feeSplit: 'split_even',
  pitchFee: 600_000,
  depositAmount: 0,
  visibility: 'public',
  ...over,
})

async function openPost(c: Club, over: Partial<MatchPostInput> = {}) {
  const ctx = ctxOf(c.id, c.admin, 'admin')
  const draft = await createMatchPost(t.db, ctx, post(over), NOW)
  await openMatchPost(t.db, ctx, draft.id, NOW)
  return draft.id
}

const pins = (viewer: Club | null, q: PinQueryInput = {}) =>
  repos.searchOpenMatchPins(
    t.db,
    viewer ? ctxOf(viewer.id, viewer.admin, 'admin') : null,
    OpenMatchPinQuery.parse({ ...BOX, level: 'any', ...q }),
    { now: NOW },
  )

async function code(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  if (e instanceof DiscoveryError) return e.problemCode
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code: unknown }).code)
  return e ? String(e) : 'no_error'
}

beforeAll(async () => {
  t = await createTestDb()
  const host = await club('host')
  const other = await club('other')
  await club('viewer')
  await club('strong')

  // A directory venue, published to the venue_search read model so its trust status shows.
  const service = { kind: 'service' as const, id: 'test' }
  const meta = {
    source: 'google_places' as const,
    sourceRef: 'pins-1',
    observedAt: at(-5 * 24).toISOString(),
    fetchedAt: at(-24).toISOString(),
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  const venueAt = offsetM(C, -800, 300)
  const ingested = await ingestCandidate(
    t.db,
    service,
    {
      source: 'google_places',
      sourceRef: 'pins-1',
      fetchedAt: meta.fetchedAt,
      observations: [
        { field: 'name', value: 'Directory Arena', ...meta },
        { field: 'location', value: { ...venueAt, accuracyM: 5 }, ...meta },
        { field: 'pitch_types', value: ['7'], ...meta },
      ],
    },
    { now: NOW },
  )
  venueId = ingested.venueId!
  await repos.refreshVenueSearch(t.db, service)

  // Directory venue: two football games and one badminton game (three hosts, two clubs).
  posts.venueLater = await openPost(host, {
    venueId,
    venueName: 'Directory Arena',
    venueLocation: venueAt,
    startsAt: at(30).toISOString(),
    endsAt: at(31).toISOString(),
  })
  posts.venueFirst = await openPost(other, {
    venueId,
    venueName: 'Directory Arena',
    venueLocation: venueAt,
    startsAt: at(10).toISOString(),
    endsAt: at(11).toISOString(),
    levelMin: 4,
    levelMax: 5,
  })
  posts.venueBadminton = await openPost(host, {
    venueId,
    venueName: 'Directory Arena',
    venueLocation: venueAt,
    sport: 'badminton',
    pitchType: null,
    startsAt: at(40).toISOString(),
    endsAt: at(41).toISOString(),
  })
  // Two free-text posts within a metre of each other share a pin; a third elsewhere.
  posts.freeA = await openPost(host, {
    startsAt: at(20).toISOString(),
    endsAt: at(21).toISOString(),
  })
  posts.freeB = await openPost(other, {
    venueLocation: offsetM(offsetM(C, 500, 0), 0.5, 0.5),
    venueName: 'Free text pitch (same place)',
    pitchFee: null,
    startsAt: at(26).toISOString(),
    endsAt: at(27).toISOString(),
  })
  posts.elsewhere = await openPost(other, {
    venueLocation: offsetM(C, 2000, 2000),
    venueName: 'Elsewhere',
    sport: 'futsal',
    pitchType: 'futsal',
    startsAt: at(60).toISOString(),
    endsAt: at(61).toISOString(),
    levelMin: 5,
    levelMax: 5,
  })
  // Outside the box, and without a position at all.
  posts.outside = await openPost(other, { venueLocation: offsetM(C, 20_000, 0) })
  posts.unplaced = await openPost(other, { venueLocation: null })

  // The viewer rates 1300 +- 100 (bands 1..2); the "other" host rates far above it.
  for (const [c, rating] of [
    [clubs.viewer!, 1300],
    [other, 2100],
  ] as const) {
    await t.raw.execute(sql`
      insert into team_reputations (club_id, rating, rating_deviation, rated_matches, last_rated_at,
        matches, weight_total, weight_no_show, weight_late_cancel, decayed_at)
      values (${c.id}, ${rating}, 50, 10, ${at(-24).toISOString()}::timestamptz, 10, 10, 0, 0,
        ${at(-24).toISOString()}::timestamptz)`)
  }
}, 180_000)

afterAll(async () => {
  await t.close()
})

describe('searchOpenMatchPins', () => {
  test('one pin per place, soonest next game first, with counts per sport', async () => {
    const r = await pins(null)
    expect(r.pins.map((p) => [p.key.slice(0, 2), p.count])).toEqual([
      ['v:', 3],
      ['p:', 2],
      ['p:', 1],
    ])
    const [venue, shared, elsewhere] = r.pins
    expect(venue).toMatchObject({
      key: `v:${venueId}`,
      venueId,
      venueName: 'Directory Arena',
      venueStatus: expect.any(String),
      sports: [
        { sport: 'football', count: 2 },
        { sport: 'badminton', count: 1 },
      ],
      fitsLevel: null,
    })
    expect(venue!.next).toMatchObject({
      postId: posts.venueFirst,
      hostClubName: 'Pins other FC',
      startsAt: at(10).toISOString(),
      acceptBy: at(7).toISOString(),
      sport: 'football',
      pitchType: 'seven_a_side',
      guestFee: 300_000,
      levelMin: 4,
      levelMax: 5,
    })
    expect(shared!.venueId).toBeNull()
    expect(shared!.venueStatus).toBeNull()
    expect(shared!.key).toMatch(/^p:-?\d+\.\d{4},-?\d+\.\d{4}$/)
    expect(shared!.next.postId).toBe(posts.freeA)
    expect(elsewhere!.sports).toEqual([{ sport: 'futsal', count: 1 }])
    // Posts with no position are counted, never pinned; posts outside the box are neither.
    expect(r.unplaced).toBe(1)
    const all = r.pins.map((p) => p.next.postId)
    expect(all).not.toContain(posts.outside)
    expect(all).not.toContain(posts.unplaced)
  })

  test('pins and the box list agree on every filter', async () => {
    for (const q of [
      {},
      { sport: 'football' },
      { sport: 'badminton' },
      { to: at(25).toISOString() },
    ]) {
      const p = await pins(null, q)
      const list = await repos.searchOpenMatches(
        t.db,
        null,
        OpenMatchQuery.parse({ ...BOX, ...q, limit: 50 }),
        { now: NOW },
      )
      expect(p.pins.reduce((n, x) => n + x.count, 0)).toBe(list.items.length)
    }
    const badminton = await pins(null, { sport: 'badminton' })
    expect(badminton.pins).toHaveLength(1)
    expect(badminton.pins[0]!.next.postId).toBe(posts.venueBadminton)
    expect(badminton.unplaced).toBe(0)
  })

  test('the box list filters by the box and measures from its centre', async () => {
    const list = await repos.searchOpenMatches(
      t.db,
      null,
      OpenMatchQuery.parse({ ...BOX, limit: 50 }),
      { now: NOW },
    )
    const ids = list.items.map((i) => i.post.id)
    expect(ids).toHaveLength(6)
    expect(ids).not.toContain(posts.outside)
    expect(ids).not.toContain(posts.unplaced)
    expect(list.items.every((i) => i.distanceM !== null)).toBe(true)
  })

  test('placement=unplaced lists exactly the posts the pins count as unplaced', async () => {
    const list = await repos.searchOpenMatches(
      t.db,
      null,
      OpenMatchQuery.parse({ placement: 'unplaced', level: 'any', limit: 50 }),
      { now: NOW },
    )
    expect(list.items.map((i) => i.post.id)).toEqual([posts.unplaced])
    expect(list.items[0]!.post.venue.location).toBeNull()
    expect(
      await code(
        repos.searchOpenMatches(
          t.db,
          null,
          OpenMatchQuery.parse({ ...BOX, placement: 'unplaced', limit: 50 }),
          { now: NOW },
        ),
      ),
    ).toBe('invalid_location')
  })

  test('fitsLevel: whether any game at the place fits the viewer club', async () => {
    const r = await pins(clubs.viewer!)
    const byKey = new Map(r.pins.map((p) => [p.key, p]))
    // The venue's next game (bands 4-5, a strong host) does not fit, but a later one does.
    expect(byKey.get(`v:${venueId}`)!.fitsLevel).toBe(true)
    // Bands 5 only, hosted by a far stronger club.
    const elsewhere = r.pins.find((p) => p.next.postId === posts.elsewhere)!
    expect(elsewhere.fitsLevel).toBe(false)
    // level=compatible drops the places with nothing that fits.
    const compatible = await pins(clubs.viewer!, { level: 'compatible' })
    expect(compatible.pins.map((p) => p.next.postId)).not.toContain(posts.elsewhere)
    expect(compatible.pins.find((p) => p.key === `v:${venueId}`)!.count).toBe(2)
  })

  test('keyset pagination by next kick-off; a cursor belongs to its query', async () => {
    const first = await pins(null, { limit: 2 })
    expect(first.pins).toHaveLength(2)
    expect(first.nextCursor).not.toBeNull()
    const second = await pins(null, { limit: 2, cursor: first.nextCursor! })
    expect(second.pins.map((p) => p.next.postId)).toEqual([posts.elsewhere])
    expect(second.nextCursor).toBeNull()
    expect(await code(pins(null, { limit: 2, sport: 'futsal', cursor: first.nextCursor! }))).toBe(
      'invalid_cursor',
    )
  })

  test('box rules: required, ordered, at most matchMaxBoxDeg a side', async () => {
    const none = { minLat: undefined, minLng: undefined, maxLat: undefined, maxLng: undefined }
    expect(await code(pins(null, none))).toBe('invalid_location')
    expect(await code(pins(null, { ...none, minLat: 10.8 }))).toBe('invalid_bbox')
    expect(await code(pins(null, { minLat: 11, minLng: 106, maxLat: 10, maxLng: 107 }))).toBe(
      'invalid_bbox',
    )
    expect(await code(pins(null, { minLat: 9, minLng: 106, maxLat: 11.5, maxLng: 107 }))).toBe(
      'bbox_too_large',
    )
    expect(await code(pins(null, { limit: 501 }))).toBe('validation_failed')
  })
})

describe('searchMapPlaces', () => {
  // Accented ward names are built from code points: no Vietnamese in code (ADR 0013).
  const cp = String.fromCodePoint
  const thaoDien = `Th${cp(0x1ea3)}o ${cp(0x0110)}i${cp(0x1ec1)}n`
  const anKhanh = `An Kh${cp(0x00e1)}nh`

  beforeAll(async () => {
    const ward = (slug: string, name: string, at: { lat: number; lng: number }, venues: number) =>
      t.raw.execute(sql`
        insert into seo_areas (province_id, ward_slug, kind, ward_name, venue_count,
          indexable_venue_count, pitches_5, pitches_7, pitches_11, pitches_other, price_venues,
          price_verified_venues, centroid_lat, centroid_lng, indexable, digest,
          content_changed_at, refreshed_at)
        values ('ho-chi-minh-city', ${slug}, 'ward', ${name}, ${venues}, 0, 0, 0, 0, 0, 0, 0,
          ${at.lat}, ${at.lng}, false, ${'0'.repeat(64)}, now(), now())`)
    await ward('thao-dien', thaoDien, offsetM(C, 100, 100), 3)
    await ward('an-khanh', anKhanh, offsetM(C, 3000, 0), 9)
    await ward('far-dien', `Xa ${cp(0x0110)}i${cp(0x1ec1)}n`, offsetM(C, 300_000, 0), 1)
  })

  const places = (q: Parameters<typeof MapPlaceQuery.parse>[0]) =>
    repos.searchMapPlaces(t.db, MapPlaceQuery.parse(q))

  test('wards by name without accents, nearest the map centre first', async () => {
    const r = await places({ q: 'dien', lat: C.lat, lng: C.lng })
    expect(r.items.map((p) => p.kind === 'ward' && p.id)).toEqual([
      'ho-chi-minh-city/thao-dien',
      'ho-chi-minh-city/far-dien',
    ])
    expect(r.items[0]).toMatchObject({ name: thaoDien, venueCount: 3 })
  })

  test('without a centre: wards by venue count, no venues', async () => {
    const r = await places({ q: 'an' })
    expect(r.items.every((p) => p.kind === 'ward')).toBe(true)
    expect(r.items[0]).toMatchObject({ id: 'ho-chi-minh-city/an-khanh' })
  })

  test('the list to pick an area from: every ward with a centre, in no need of a query', async () => {
    const wards = await repos.listMapWards(t.db)
    expect(wards.map((w) => w.id).sort()).toEqual([
      'ho-chi-minh-city/an-khanh',
      'ho-chi-minh-city/far-dien',
      'ho-chi-minh-city/thao-dien',
    ])
    expect(wards.find((w) => w.name === anKhanh)).toMatchObject({
      provinceId: 'ho-chi-minh-city',
      venueCount: 9,
    })
  })

  test('directory venues near the centre, after the wards', async () => {
    const r = await places({ q: 'arena', lat: C.lat, lng: C.lng })
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'venue', id: venueId, name: 'Directory Arena' }),
    ])
    const far = await places({ q: 'arena', lat: 21.03, lng: 105.85 })
    expect(far.items).toEqual([])
  })

  test('refuses short text and oversized limits', async () => {
    expect(await code(places({ q: 'x' }))).toBe('query_too_short')
    expect(await code(places({ q: 'dien', limit: 13 }))).toBe('validation_failed')
    expect(await code(places({ q: 'dien', lat: C.lat }))).toBe('invalid_location')
  })
})
