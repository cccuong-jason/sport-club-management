/**
 * Venue search against real Postgres (PGlite + PostGIS + pg_trgm) with the real
 * migrations, grants and RLS: candidates go through venue truth ingest, the read model is
 * built by refreshVenueSearch(), and searchVenues() reads it as the public role.
 */
import {
  VenueSearchQuery,
  type ObservationInput,
  type VenueCandidate,
  type VenueSearchQuery as VenueSearchQueryInput,
  type VenueSearchResponse,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { DiscoveryError, rankVenue, refreshVenueSearch, searchVenues } from '../src/discovery'
import { ingestCandidate, withVenueWriter, type VenueActor } from '../src/venue-truth'
import { offsetM } from '../src/venue-truth/fixtures'
import { createTestDb, ctxOf, firstRow, seedClub, seedUser, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-01T12:00:00Z') // Tuesday 19:00 in Vietnam
const DAY = 86_400_000
const C = { lat: 10.73, lng: 106.72 }
const service: VenueActor = { kind: 'service', id: 'crawler' }

/** Vietnamese spellings built from code points (no Vietnamese in code, ADR 0013). */
const cp = (...codes: number[]) => String.fromCodePoint(...codes)
const ACCENTED_NAME = `S${cp(0xe2)}n Ph${cp(0xfa)} Th${cp(0x1ecd)}` // "San Phu Tho" with accents
const ACCENTED_QUERY = `ph${cp(0xfa)}`

let t: TestDb
const ids: Record<string, string> = {}
const slugs: Record<string, string> = {}

const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6]

function candidate(
  ref: string,
  name: string,
  at: { lat: number; lng: number } | null,
  extra: (m: Meta) => ObservationInput[],
): VenueCandidate {
  const m = meta(ref)
  return {
    source: 'google_places',
    sourceRef: ref,
    fetchedAt: m.fetchedAt,
    observations: [
      { field: 'name', value: name, ...m },
      ...(at ? [{ field: 'location' as const, value: { ...at, accuracyM: 10 }, ...m }] : []),
      ...extra(m),
    ],
  }
}

type Meta = ReturnType<typeof meta>
function meta(ref: string) {
  return {
    source: 'google_places' as const,
    sourceRef: ref,
    observedAt: new Date(NOW.getTime() - 10 * DAY).toISOString(),
    fetchedAt: new Date(NOW.getTime() - DAY).toISOString(),
    evidenceKey: null,
    extractor: 'places-v1',
    extractorConfidence: 1,
  }
}

const search = (q: VenueSearchQueryInput, now = NOW) =>
  searchVenues(t.db, VenueSearchQuery.parse(q), { now })
const names = (r: VenueSearchResponse) => r.items.map((i) => i.name)

async function expectCode(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(DiscoveryError)
  expect((e as DiscoveryError).problemCode).toBe(code)
}

beforeAll(async () => {
  t = await createTestDb()
  const cands: [string, VenueCandidate][] = [
    [
      'alpha',
      candidate('p-alpha', 'Alpha Arena', offsetM(C, 200, 0), (m) => [
        { field: 'pitch_types', value: ['5', '7'], ...m },
        {
          field: 'opening_hours',
          value: [{ days: ALL_WEEK, open: '05:00', close: '23:00' }],
          ...m,
        },
        {
          field: 'price',
          value: {
            pitchType: '5',
            dayType: 'weekday',
            from: '17:00',
            to: '22:00',
            amountVnd: 300_000,
            unit: 'hour',
          },
          ...m,
        },
        {
          field: 'price',
          value: {
            pitchType: '5',
            dayType: 'weekend',
            from: '05:00',
            to: '23:00',
            amountVnd: 400_000,
            unit: 'hour',
          },
          ...m,
        },
        { field: 'phone', value: '+84901234567', ...m },
        { field: 'address', value: '1 Test Road', ...m },
        { field: 'photo', value: 'https://images.example.com/alpha.jpg', ...m },
      ]),
    ],
    [
      'bravo',
      candidate('p-bravo', ACCENTED_NAME, offsetM(C, 0, 1500), (m) => [
        { field: 'pitch_types', value: ['7'], ...m },
        // Saturday evening into Sunday morning: wraps past the end of the week.
        { field: 'opening_hours', value: [{ days: [6], open: '18:00', close: '02:00' }], ...m },
        {
          field: 'price',
          value: {
            pitchType: '7',
            dayType: 'weekend',
            from: '18:00',
            to: '02:00',
            amountVnd: 500_000,
            unit: 'match',
          },
          ...m,
        },
      ]),
    ],
    [
      'charlie',
      candidate('p-charlie', 'Gamma Field', offsetM(C, -4000, 0), (m) => [
        { field: 'pitch_types', value: ['11'], ...m },
      ]),
    ],
    ['delta', candidate('p-delta', 'Delta Ground', offsetM(C, 25_000, 0), () => [])],
    [
      'echo',
      candidate('p-echo', 'Echo Pitch', offsetM(C, -800, 0), (m) => [
        { field: 'pitch_types', value: ['5'], ...m },
      ]),
    ],
    ['foxtrot', candidate('p-foxtrot', 'Foxtrot Nowhere', null, () => [])],
  ]
  for (const [key, c] of cands) {
    const r = await ingestCandidate(t.db, service, c, { now: NOW })
    ids[key] = r.venueId!
    slugs[key] = r.slug!
  }
}, 120_000)

afterAll(async () => {
  await t.close()
})

describe('refreshVenueSearch (read model)', () => {
  test('builds one row per located venue, with prices, hours and completeness', async () => {
    const r = await refreshVenueSearch(t.db, service)
    expect(r).toMatchObject({ upserted: 5, removed: 0 })
    const rows = (
      await t.raw.execute(
        sql`select venue_id, completeness, pitch_types, open_hours::text as open_hours, price_from_vnd from venue_search order by name`,
      )
    ).rows as {
      venue_id: string
      completeness: number
      pitch_types: string[]
      open_hours: string | null
      price_from_vnd: number | null
    }[]
    expect(rows).toHaveLength(5)
    expect(rows.map((x) => x.venue_id)).not.toContain(ids.foxtrot)
    const alpha = rows.find((x) => x.venue_id === ids.alpha)!
    expect(alpha.completeness).toBe(1)
    expect(alpha.pitch_types).toEqual(['5', '7'])
    expect(Number(alpha.price_from_vnd)).toBe(300_000)
    const bravo = rows.find((x) => x.venue_id === ids.bravo)!
    // Saturday 18:00 to 24:00, and Sunday 00:00 to 02:00 (wrapped to the start of the week).
    expect(bravo.open_hours).toBe('{[0,120),[9720,10080)}')
    const charlie = rows.find((x) => x.venue_id === ids.charlie)!
    expect(charlie.completeness).toBeCloseTo(1 / 6, 6)
    expect(charlie.open_hours).toBeNull()
    const prices = firstRow<{ n: number }>(
      await t.raw.execute(sql`select count(*)::int as n from venue_search_prices`),
    ).n
    expect(prices).toBe(3)
  })

  test('is idempotent: a second run with no changes rebuilds nothing', async () => {
    expect(await refreshVenueSearch(t.db, service)).toEqual({ scanned: 0, upserted: 0, removed: 0 })
  })

  test('is incremental: only changed venues are rebuilt; all=true rebuilds everything', async () => {
    await t.raw.execute(
      sql`update venues set status = 'possibly_closed', updated_at = now() where id = ${ids.echo}`,
    )
    await t.raw.execute(
      sql`update venues set status = 'verified', last_verified_at = ${new Date(NOW.getTime() - 2 * DAY).toISOString()}::timestamptz, updated_at = now() where id = ${ids.alpha}`,
    )
    expect(await refreshVenueSearch(t.db, service)).toMatchObject({ upserted: 2 })
    expect(await refreshVenueSearch(t.db, service, { all: true, batchSize: 2 })).toMatchObject({
      scanned: 6,
      upserted: 5,
    })
  })

  test('removes the row of a venue that lost its location', async () => {
    await t.raw.execute(
      sql`update venues set location = null, updated_at = now() where id = ${ids.delta}`,
    )
    expect(await refreshVenueSearch(t.db, service)).toMatchObject({ removed: 1 })
    expect(
      await refreshVenueSearch(t.db, service, { venueIds: [ids.delta!, 'not-a-uuid'] }),
    ).toEqual({
      scanned: 1,
      upserted: 0,
      removed: 0,
    })
  })

  test('concurrent refreshes converge on the same rows (no duplicate price rows)', async () => {
    await t.raw.execute(
      sql`update venue_facts set updated_at = now() where venue_id = ${ids.alpha}`,
    )
    const [a, b] = await Promise.all([
      refreshVenueSearch(t.db, service),
      refreshVenueSearch(t.db, service, { venueIds: [ids.alpha!] }),
    ])
    expect(a.upserted + b.upserted).toBeGreaterThanOrEqual(1)
    const n = firstRow<{ n: number }>(
      await t.raw.execute(
        sql`select count(*)::int as n from venue_search_prices where venue_id = ${ids.alpha}`,
      ),
    ).n
    expect(n).toBe(2)
  })

  test('the public role and club contexts cannot write the read model; the writer can', async () => {
    const admin = await seedUser(t, 'RmAdmin')
    const club = await seedClub(t, 'Rm FC', admin)
    await expect(
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
        tx.execute(sql`update venue_search set name = 'x'`),
      ),
    ).rejects.toThrow()
    await expect(
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
        tx.execute(sql`delete from venue_search_prices`),
      ),
    ).rejects.toThrow()
    const n = await withVenueWriter(
      t.db,
      service,
      async (tx) =>
        firstRow<{ n: number }>(await tx.execute(sql`select count(*)::int as n from venue_search`))
          .n,
    )
    expect(n).toBe(4)
  })
})

describe('searchVenues', () => {
  test('near a point: within the radius, possibly_closed excluded by default', async () => {
    const r = await search({ lat: C.lat, lng: C.lng, sort: 'distance' })
    expect(names(r)).toEqual(['Alpha Arena', ACCENTED_NAME, 'Gamma Field'])
    const expected = [200, 1500, 4000]
    r.items.forEach((i, n) => expect(Math.abs(i.distanceM - expected[n]!)).toBeLessThan(30))
    expect(r.nextCursor).toBeNull()
    expect(r.asOf).toBe(NOW.toISOString())
  })

  test('includePossiblyClosed brings the possibly closed venue back', async () => {
    const r = await search({
      lat: C.lat,
      lng: C.lng,
      sort: 'distance',
      includePossiblyClosed: true,
    })
    expect(names(r)).toEqual(['Alpha Arena', 'Echo Pitch', ACCENTED_NAME, 'Gamma Field'])
  })

  test('minTrust filters by status', async () => {
    expect(names(await search({ lat: C.lat, lng: C.lng, minTrust: 'verified' }))).toEqual([
      'Alpha Arena',
    ])
    expect(names(await search({ lat: C.lat, lng: C.lng, minTrust: 'multi_source' }))).toEqual([
      'Alpha Arena',
    ])
  })

  test('relevance puts the close, verified, complete venue first and explains the score', async () => {
    const r = await search({ lat: C.lat, lng: C.lng })
    expect(r.items[0]!.name).toBe('Alpha Arena')
    const scores = r.items.map((i) => i.rank.score)
    expect([...scores].sort((a, b) => b - a)).toEqual(scores)
    for (const i of r.items) {
      expect(i.rank.score).toBeGreaterThanOrEqual(0)
      expect(i.rank.score).toBeLessThanOrEqual(1)
    }
  })

  test('the SQL score equals the pure rankVenue() for every row (parity)', async () => {
    const r = await search({ lat: C.lat, lng: C.lng, includePossiblyClosed: true })
    const rows = (
      await t.raw.execute(
        sql`select slug, status, confidence, completeness, fresh_at from venue_search`,
      )
    ).rows as {
      slug: string
      status: never
      confidence: number
      completeness: number
      fresh_at: string | null
    }[]
    for (const item of r.items) {
      const row = rows.find((x) => x.slug === item.slug)!
      const expected = rankVenue(
        {
          distanceM: item.distanceM,
          status: row.status,
          confidence: Number(row.confidence),
          freshAt: row.fresh_at ? new Date(row.fresh_at) : null,
          completeness: Number(row.completeness),
        },
        NOW,
      )
      // distanceM is rounded to the metre; everything else is exact to float noise.
      expect(item.rank.trust).toBeCloseTo(expected.trust, 6)
      expect(item.rank.freshness).toBeCloseTo(expected.freshness, 9)
      expect(item.rank.completeness).toBeCloseTo(expected.completeness, 6)
      expect(item.rank.distance).toBeCloseTo(expected.distance, 3)
      expect(item.rank.score).toBeCloseTo(expected.score, 3)
    }
  })

  test('pitch type filter', async () => {
    expect(
      names(await search({ lat: C.lat, lng: C.lng, pitchType: '7', sort: 'distance' })),
    ).toEqual(['Alpha Arena', ACCENTED_NAME])
    expect(names(await search({ lat: C.lat, lng: C.lng, pitchType: '11' }))).toEqual([
      'Gamma Field',
    ])
  })

  test('open at a local time: Tuesday 19:00 in Vietnam', async () => {
    const r = await search({ lat: C.lat, lng: C.lng, openAt: '2026-12-01T12:00:00Z' })
    expect(names(r)).toEqual(['Alpha Arena'])
  })

  test('open past midnight: Sunday 00:30 in Vietnam is inside Saturday 18:00-02:00', async () => {
    const r = await search({ lat: C.lat, lng: C.lng, openAt: '2026-12-05T17:30:00Z' })
    expect(names(r)).toEqual([ACCENTED_NAME])
    // The same instant written with a +07:00 offset.
    expect(
      names(await search({ lat: C.lat, lng: C.lng, openAt: '2026-12-06T00:30:00+07:00' })),
    ).toEqual([ACCENTED_NAME])
    // Sunday 02:00 is the close: nothing is open (Alpha opens at 05:00).
    expect(names(await search({ lat: C.lat, lng: C.lng, openAt: '2026-12-05T19:00:00Z' }))).toEqual(
      [],
    )
    expect(names(await search({ lat: C.lat, lng: C.lng, openAt: '2026-12-05T22:30:00Z' }))).toEqual(
      ['Alpha Arena'],
    )
  })

  test('price for the slot covering the local time', async () => {
    const weekday = await search({
      lat: C.lat,
      lng: C.lng,
      pitchType: '5',
      openAt: '2026-12-01T12:00:00Z',
      priceMaxVnd: 350_000,
    })
    expect(names(weekday)).toEqual(['Alpha Arena'])
    expect(weekday.items[0]!.priceAt).toEqual({
      pitchType: '5',
      sport: 'football',
      amountVnd: 300_000,
      unit: 'hour',
    })
    expect(weekday.items[0]!.priceFrom).toEqual({
      pitchType: '5',
      sport: 'football',
      amountVnd: 300_000,
      unit: 'hour',
    })

    // Saturday 10:00: only the weekend slot applies.
    const weekend = await search({
      lat: C.lat,
      lng: C.lng,
      pitchType: '5',
      openAt: '2026-12-05T03:00:00Z',
    })
    expect(weekend.items[0]!.priceAt).toEqual({
      pitchType: '5',
      sport: 'football',
      amountVnd: 400_000,
      unit: 'hour',
    })
    expect(
      names(
        await search({
          lat: C.lat,
          lng: C.lng,
          pitchType: '5',
          openAt: '2026-12-05T03:00:00Z',
          priceMaxVnd: 350_000,
        }),
      ),
    ).toEqual([])

    // Overnight slot, Sunday 00:30.
    const night = await search({
      lat: C.lat,
      lng: C.lng,
      pitchType: '7',
      openAt: '2026-12-05T17:30:00Z',
    })
    expect(night.items[0]!.priceAt).toEqual({
      pitchType: '7',
      sport: 'football',
      amountVnd: 500_000,
      unit: 'match',
    })

    // Without openAt the price filter looks at any slot, and priceAt stays null.
    const any = await search({ lat: C.lat, lng: C.lng, priceMinVnd: 450_000 })
    expect(names(any)).toEqual([ACCENTED_NAME])
    expect(any.items[0]!.priceAt).toBeNull()
    expect(names(await search({ lat: C.lat, lng: C.lng, priceMinVnd: 0, priceMaxVnd: 0 }))).toEqual(
      [],
    )
  })

  test('name search is accent- and case-insensitive on both sides', async () => {
    for (const q of ['san phu tho', 'PHU THO', ACCENTED_QUERY, ACCENTED_NAME, 'phu-tho']) {
      expect(names(await search({ lat: C.lat, lng: C.lng, q }))).toEqual([ACCENTED_NAME])
    }
    expect(names(await search({ lat: C.lat, lng: C.lng, q: 'alp' }))).toEqual(['Alpha Arena'])
    // Trigram word similarity forgives a typo.
    expect(names(await search({ lat: C.lat, lng: C.lng, q: 'gama field' }))).toEqual([
      'Gamma Field',
    ])
    expect(names(await search({ lat: C.lat, lng: C.lng, q: 'zzzz' }))).toEqual([])
  })

  test('inside a map box, distances from the box centre', async () => {
    const sw = offsetM(C, -5000, -5000)
    const ne = offsetM(C, 5000, 5000)
    const r = await search({
      minLat: sw.lat,
      minLng: sw.lng,
      maxLat: ne.lat,
      maxLng: ne.lng,
      sort: 'distance',
    })
    expect(names(r)).toEqual(['Alpha Arena', ACCENTED_NAME, 'Gamma Field'])
    expect(r.items[0]!.distanceM).toBeGreaterThan(150)
    const small = await search({
      minLat: C.lat,
      minLng: C.lng - 0.001,
      maxLat: C.lat + 0.01,
      maxLng: C.lng + 0.001,
    })
    expect(names(small)).toEqual(['Alpha Arena'])
  })

  test('keyset pagination walks the same order as one page, for both sorts', async () => {
    for (const sort of ['relevance', 'distance'] as const) {
      const all = await search({ lat: C.lat, lng: C.lng, sort, includePossiblyClosed: true })
      const seen: string[] = []
      let cursor: string | undefined
      for (let i = 0; i < 10; i++) {
        const page = await search({
          lat: C.lat,
          lng: C.lng,
          sort,
          includePossiblyClosed: true,
          limit: 1,
          cursor,
        })
        seen.push(...names(page))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
      expect(seen).toEqual(names(all))
    }
  })

  test('later pages reuse the first page clock (stable order while time passes)', async () => {
    const first = await search({ lat: C.lat, lng: C.lng, limit: 1 })
    const later = await search(
      { lat: C.lat, lng: C.lng, limit: 1, cursor: first.nextCursor! },
      new Date(NOW.getTime() + 400 * DAY),
    )
    expect(later.asOf).toBe(NOW.toISOString())
  })

  test('a cursor from another query, or garbage, is invalid_cursor', async () => {
    const first = await search({ lat: C.lat, lng: C.lng, limit: 1 })
    await expectCode(
      search({ lat: C.lat, lng: C.lng, limit: 1, pitchType: '7', cursor: first.nextCursor! }),
      'invalid_cursor',
    )
    await expectCode(search({ lat: C.lat, lng: C.lng, cursor: 'not-a-cursor!' }), 'invalid_cursor')
    await expectCode(
      search({ lat: C.lat, lng: C.lng, sort: 'distance', cursor: first.nextCursor! }),
      'invalid_cursor',
    )
  })

  test('refusals carry specific problem codes', async () => {
    await expectCode(search({ lat: C.lat, lng: C.lng, radiusM: 20_001 }), 'radius_too_large')
    await expectCode(search({ lat: C.lat }), 'invalid_location')
    await expectCode(search({}), 'invalid_location')
    await expectCode(search({ lat: 91, lng: 0 }), 'invalid_location')
    await expectCode(search({ minLat: 11, minLng: 106, maxLat: 10, maxLng: 107 }), 'invalid_bbox')
    await expectCode(search({ minLat: 10, minLng: 106, maxLat: 11, maxLng: 107 }), 'bbox_too_large')
    await expectCode(
      search({ lat: C.lat, lng: C.lng, priceMinVnd: 2, priceMaxVnd: 1 }),
      'invalid_price_range',
    )
    await expectCode(search({ lat: C.lat, lng: C.lng, q: ' a ' }), 'query_too_short')
  })
})
