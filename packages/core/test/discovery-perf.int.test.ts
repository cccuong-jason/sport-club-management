/**
 * Venue search at scale: 20,000 venues in the read model (5,000 packed into one city
 * district, the rest spread over the country), with prices and opening hours. Checks
 * that the hot queries use the intended indexes (EXPLAIN) and stay inside a time budget
 * on PGlite (WASM, single-threaded: a production Postgres is much faster).
 */
import { VenueSearchQuery, type VenueSearchQuery as Q } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { searchVenues } from '../src/discovery'
import { createTestDb, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-01T12:00:00Z')
const C = { lat: 10.73, lng: 106.72 }
const N = 20_000
const DENSE = 5_000
/** Per query on PGlite; generous on purpose so CI noise does not flake it. */
const BUDGET_MS = 1500

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
  await t.raw.execute(
    sql.raw(`insert into venues (id, slug, display_name, status)
    select md5('v' || g)::uuid, 'venue-' || g, 'Venue ' || g, 'unverified'
    from generate_series(1, ${N}) g`),
  )
  // Deterministic pseudo-random positions: the first DENSE within ~10 km of the centre.
  await t.raw.execute(
    sql.raw(`insert into venue_search (venue_id, slug, name, name_search, location,
      status, confidence, completeness, pitch_types, open_hours, price_from_vnd, price_from_unit,
      price_from_pitch_type, last_verified_at, fresh_at, source_updated_at)
    select md5('v' || g)::uuid, 'venue-' || g,
      'Venue ' || g || ' ' || (array['alpha','bravo','charlie','delta','echo','phu tho','thong nhat','hoa binh'])[1 + g % 8],
      'venue ' || g || ' ' || (array['alpha','bravo','charlie','delta','echo','phu tho','thong nhat','hoa binh'])[1 + g % 8],
      case when g <= ${DENSE}
        then ST_SetSRID(ST_MakePoint(${C.lng} + ((g * 7919) % 2000 - 1000) / 10000.0, ${C.lat} + ((g * 104729) % 2000 - 1000) / 10000.0), 4326)::geography
        else ST_SetSRID(ST_MakePoint(103.0 + ((g * 7919) % 6000) / 1000.0, 8.5 + ((g * 104729) % 14000) / 1000.0), 4326)::geography
      end,
      (array['unverified','multi_source','verified','possibly_closed'])[1 + g % 4],
      ((g % 100) / 100.0)::real, ((g % 7) / 6.0)::real,
      case when g % 3 = 0 then array['5','7'] when g % 3 = 1 then array['7'] else array['11'] end,
      case when g % 5 = 0 then null else '{[300,1380),[1740,2820),[3180,4260),[4620,5700),[6060,7140),[7500,8580),[8940,10020)}'::int4multirange end,
      200000 + (g % 10) * 50000, 'hour', case when g % 3 = 2 then '11' else '7' end,
      now() - (g % 400) * interval '1 day', now() - (g % 400) * interval '1 day', now()
    from generate_series(1, ${N}) g`),
  )
  await t.raw.execute(
    sql.raw(`insert into venue_search_prices (venue_id, fact_key, pitch_type, week_minutes, amount_vnd, unit)
    select md5('v' || g)::uuid, 'k' || g, case when g % 3 = 2 then '11' else '7' end,
      '{[1020,1320),[2460,2760),[3900,4200),[5340,5640),[6780,7080)}'::int4multirange,
      200000 + (g % 10) * 50000, 'hour'
    from generate_series(1, ${N}) g`),
  )
  for (const table of ['venue_search', 'venue_search_prices'])
    await t.client.query(`vacuum analyze ${table}`)
}, 300_000)

afterAll(async () => {
  await t.close()
})

async function timed(q: Q) {
  const started = performance.now()
  const r = await searchVenues(t.db, VenueSearchQuery.parse(q), { now: NOW })
  return { r, ms: performance.now() - started }
}

async function plan(where: string) {
  const rows = (
    await t.raw.execute(sql.raw(`explain select venue_id from venue_search s where ${where}`))
  ).rows as { 'QUERY PLAN': string }[]
  return rows.map((r) => r['QUERY PLAN']).join('\n')
}

describe('venue search on 20k venues', () => {
  test('the radius filter uses the GiST index', async () => {
    const p = await plan(
      `ST_DWithin(s.location, ST_SetSRID(ST_MakePoint(${C.lng}, ${C.lat}), 4326)::geography, 2000)`,
    )
    expect(p).toContain('venue_search_location_gist')
  })

  test('the name filter uses the trigram index', async () => {
    const p = await plan(`s.name_search like '%19876%'`)
    expect(p, p).toContain('venue_search_name_trgm')
  })

  const cases: [string, Q][] = [
    ['dense radius, relevance', { lat: C.lat, lng: C.lng, radiusM: 5000 }],
    ['max radius, relevance', { lat: C.lat, lng: C.lng, radiusM: 20_000 }],
    ['max radius, by distance', { lat: C.lat, lng: C.lng, radiusM: 20_000, sort: 'distance' }],
    [
      'all filters at once',
      {
        lat: C.lat,
        lng: C.lng,
        radiusM: 20_000,
        pitchType: '7',
        openAt: '2026-12-01T12:00:00Z',
        priceMaxVnd: 400_000,
        minTrust: 'multi_source',
      },
    ],
    ['name search', { lat: C.lat, lng: C.lng, radiusM: 20_000, q: 'phu tho' }],
    [
      'map box',
      { minLat: C.lat - 0.1, minLng: C.lng - 0.1, maxLat: C.lat + 0.1, maxLng: C.lng + 0.1 },
    ],
  ]

  test.each(cases)('%s stays inside the budget', async (_name, q) => {
    await timed(q) // warm the plan cache
    const { r, ms } = await timed(q)
    expect(r.items.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(BUDGET_MS)
  })

  test('deep pagination stays cheap (keyset, no offset)', async () => {
    let cursor: string | undefined
    let worst = 0
    let pages = 0
    for (; pages < 10; pages++) {
      const { r, ms } = await timed({ lat: C.lat, lng: C.lng, radiusM: 20_000, limit: 50, cursor })
      worst = Math.max(worst, ms)
      if (!r.nextCursor) break
      cursor = r.nextCursor
    }
    expect(pages).toBe(10)
    expect(worst).toBeLessThan(BUDGET_MS)
  })
})
