import { beforeAll, describe, expect, test } from 'vitest'
import { haversineKm } from '../src/vietnam'
import {
  fakeGeocoder,
  geocodeAddress,
  geocodeQueries,
  memoryGeocodeCache,
  normalizeAddress,
  PLACE_MARGIN_M,
  type GeocodeHit,
  type GeocodeOutcome,
  type PlaceLocator,
} from '../src/geocode'
import fixture from './fixtures/geocode/houses.json'

/*
 * How often an accepted exact pin is right (ADR 0098). Real addresses whose venue another source
 * has placed, against every house and alley OpenStreetMap has for them, right or wrong. The
 * ladder and the judging are the real ones; only the geocoder's search is played.
 */

type Case = {
  address: string
  pins: { lat: number; lng: number; from: string }[]
  codes: string[]
  hits: {
    osm: string
    lat: number
    lng: number
    road: string
    number?: string
    m: Record<string, number | null>
  }[]
}
const cases = fixture.cases as unknown as Case[]

/**
 * A pin shown wrong: OpenStreetMap's house and its pitch of the venue's name lie 129 m apart, and
 * the listing's pin 1.5 km from both.
 */
const WRONG_PIN = /^926 .* Kim Giang,/

const run = async (c: Case): Promise<{ out: GeocodeOutcome; away: number; wardM: number }> => {
  const a = normalizeAddress(c.address)
  const hits = c.hits.map((h): GeocodeHit => ({
    lat: h.lat,
    lng: h.lng,
    osm: h.osm,
    placeRank: h.number ? 30 : 27,
    category: h.number ? 'place' : 'highway',
    type: h.number ? 'house' : 'service',
    addressType: h.number ? 'place' : 'road',
    name: h.number ? null : h.road,
    displayName: h.road,
    address: {
      ...(h.number ? { house_number: h.number } : {}),
      road: h.road,
      city: a.provinceName!,
    },
    bbox: null,
  }))
  const metres = (lat: number, lng: number, codes: readonly string[]) => {
    const h = c.hits.find((x) => x.lat === lat && x.lng === lng)!
    const d = codes.map((k) => h.m[k] ?? null).filter((x) => x !== null)
    return d.length ? Math.min(...d) : null
  }
  const locator: PlaceLocator = {
    locate: async (points, codes) => ({
      distancesM: points.map((p) => metres(p.lat, p.lng, codes)),
      missing: codes.filter((k) => c.hits.every((h) => (h.m[k] ?? null) === null)),
    }),
  }
  const houses = geocodeQueries(a).filter((q) => q.level === 'house')
  const out = await geocodeAddress(a, null, {
    geocoder: fakeGeocoder(Object.fromEntries(houses.map((q) => [q.q, hits]))),
    cache: memoryGeocodeCache(),
    locator,
  })
  if (out.status !== 'geocoded') return { out, away: Infinity, wardM: Infinity }
  const away = Math.min(...c.pins.map((p) => haversineKm(out.lat, out.lng, p.lat, p.lng) * 1000))
  return { out, away, wardM: metres(out.lat, out.lng, c.codes) ?? Infinity }
}

describe('accepted exact pins against independent ones', () => {
  let exact: { away: number; wardM: number; address: string }[]
  beforeAll(async () => {
    const all = await Promise.all(
      cases
        .filter((c) => !WRONG_PIN.test(c.address))
        .map(async (c) => ({ ...(await run(c)), address: c.address })),
    )
    exact = all.filter((r) => r.out.status === 'geocoded' && r.out.level === 'house')
  })

  test('at least 95 % within 500 m, all in the right ward', () => {
    const share = (m: number) => exact.filter((r) => r.away <= m).length / exact.length
    console.info(
      `exact pins: ${exact.length} of ${fixture.addresses} addresses; within 300 m ${(share(300) * 100).toFixed(1)} %, within 500 m ${(share(500) * 100).toFixed(1)} %`,
    )
    expect(exact.length).toBeGreaterThan(100)
    expect(share(500)).toBeGreaterThanOrEqual(0.95)
    expect(exact.every((r) => r.wardM <= PLACE_MARGIN_M)).toBe(true)
  })
})
