import { beforeAll, describe, expect, test } from 'vitest'
import {
  geocodeAddress,
  geocodeCacheKey,
  geocodeQueries,
  memoryGeocodeCache,
  normalizeAddress,
  type GeocodeHit,
  type GeocodeOutcome,
  type PlaceLocator,
} from '../src/geocode'
import { haversineKm } from '../src/vietnam'
import fixture from './fixtures/geocode/sample.json'

/*
 * The one live sample of ADR 0098: 40 addresses, every rung asked, answers recorded. Judged from
 * the recording alone; no request is possible here.
 */

type Venue = {
  id: string
  name: string
  address: string
  pin: { lat: number; lng: number } | null
  pinFrom: string
}
type Answer = GeocodeHit & { m: Record<string, number | null> }
const venues = fixture.venues as Venue[]
const answers = fixture.answers as unknown as Record<string, Answer[]>

const spots = new Map<string, Answer['m']>()
for (const hits of Object.values(answers))
  for (const h of hits)
    spots.set(`${h.lat},${h.lng}`, { ...spots.get(`${h.lat},${h.lng}`), ...h.m })
const locator: PlaceLocator = {
  locate: async (points, codes) => ({
    distancesM: points.map((p) => {
      const m = spots.get(`${p.lat},${p.lng}`)!
      const d = codes.map((c) => m[c] ?? null).filter((x) => x !== null)
      return d.length ? Math.min(...d) : null
    }),
    missing: [],
  }),
}

describe('the recorded live sample', () => {
  const results = new Map<string, { v: Venue; out: GeocodeOutcome; away: number | null }>()
  beforeAll(async () => {
    const cache = memoryGeocodeCache()
    for (const [query, hits] of Object.entries(answers)) {
      const key = geocodeCacheKey('nominatim', query)
      await cache.put({
        key,
        provider: 'nominatim',
        query,
        status: hits.length ? 'found' : 'not_found',
        hits,
        attribution: '',
        fetchedAt: '2027-01-03T00:00:00Z',
      })
    }
    for (const v of venues) {
      const out = await geocodeAddress(normalizeAddress(v.address), v.name, {
        geocoder: null,
        provider: 'nominatim',
        cache,
        locator,
      })
      const away =
        out.status === 'geocoded' && v.pin
          ? haversineKm(out.lat, out.lng, v.pin.lat, v.pin.lng) * 1000
          : null
      results.set(v.id, { v, out, away })
    }
  })

  test('every query of today has its recorded answer, at most four per venue', () => {
    for (const v of venues) {
      const q = geocodeQueries(normalizeAddress(v.address), v.name)
      expect(q.length).toBeLessThanOrEqual(4)
      for (const x of q) expect(answers, x.q).toHaveProperty([x.q])
    }
  })

  test('the address of the first wrong pin in production now gives its own campus', () => {
    const { out } = results.get('g034')!
    expect(out).toMatchObject({ status: 'geocoded', level: 'house', osm: 'way/1198891357' })
  })

  test('exact pins are where the independent pin is', () => {
    const exact = [...results.values()].filter(
      (r) => r.out.status === 'geocoded' && r.out.level === 'house',
    )
    const placed = exact.filter((r) => r.away !== null)
    const levels: Record<string, number> = {}
    for (const { out } of results.values()) {
      const k = out.status === 'geocoded' ? out.level : 'none'
      levels[k] = (levels[k] ?? 0) + 1
    }
    console.info(
      `sample: ${JSON.stringify(levels)}; exact ${placed
        .map((r) => `${r.v.id}(${r.v.pinFrom}) ${Math.round(r.away!)} m`)
        .join(', ')}`,
    )
    expect(placed.length).toBeGreaterThanOrEqual(9)
    // Too few for a share. The one miss is the listing's own address: an office tower 720 m away.
    expect(placed.filter((r) => r.away! > 500).map((r) => r.v.id)).toEqual(['r013'])
  })
})
