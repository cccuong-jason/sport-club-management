import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { loadAreas } from '../src/area'
import {
  countByProvince,
  provinceOf,
  SELECT_POLICY,
  venuesForArea,
} from '../src/osm-extract/select'
import { testArea } from './osm-extract-helpers'

// Two provinces sharing a border at lng 106, overlapping by 0.1 degrees.
const west = testArea('west', { south: 10, west: 105, north: 11, east: 106.05 })
const east = testArea('east', { south: 10, west: 105.95, north: 11, east: 107 })
// A city north of the east province, its box overlapping east's by 0.05 degrees, with a
// triangular outline. (Province-level boxes sit side by side; relative depth would not let
// a box nested inside another win.)
const city = testArea(
  'city',
  { south: 10.95, west: 106.4, north: 11.4, east: 106.8 },
  {
    kind: 'city',
    polygon: [
      [10.95, 106.4],
      [10.95, 106.8],
      [11.4, 106.4],
    ],
  },
)
const district = testArea(
  'district',
  { south: 10.1, west: 106.1, north: 10.2, east: 106.2 },
  { kind: 'district', province: 'east' },
)
const shaped = testArea(
  'shaped',
  { south: 10.1, west: 105.1, north: 10.3, east: 105.3 },
  {
    kind: 'district',
    polygon: [
      [10.1, 105.1],
      [10.1, 105.3],
      [10.3, 105.1],
    ],
  },
)
const areas = [west, east, city, district, shaped]
const at = (lat: number, lng: number) => ({ geometry: { lat, lng } })

describe('provinceOf', () => {
  test('inside one box only', () => {
    expect(provinceOf({ lat: 10.5, lng: 105.5 }, areas)?.id).toBe('west')
  })
  test('in the overlap, the box it lies deeper inside', () => {
    expect(provinceOf({ lat: 10.5, lng: 105.99 }, areas)?.id).toBe('west')
    expect(provinceOf({ lat: 10.5, lng: 106.01 }, areas)?.id).toBe('east')
  })
  test('a city polygon takes its points; outside the polygon a neighbour does', () => {
    expect(provinceOf({ lat: 11.1, lng: 106.45 }, areas)?.id).toBe('city')
    // In the overlap and inside the outline: deeper in the city box than in east's.
    expect(provinceOf({ lat: 10.97, lng: 106.45 }, areas)?.id).toBe('city')
    // In the overlap but outside the outline.
    expect(provinceOf({ lat: 10.99, lng: 106.79 }, areas)?.id).toBe('east')
    // In the city box, outside its outline and every other box: the nearest box.
    expect(provinceOf({ lat: 11.35, lng: 106.75 }, areas)?.id).toBe('city')
  })
  test('outside every box: the nearest within the gap, else none', () => {
    expect(provinceOf({ lat: 11.1, lng: 105.5 }, areas)?.id).toBe('west')
    expect(provinceOf({ lat: 13, lng: 106.5 }, areas)).toBeNull()
    expect(provinceOf({ lat: 11.1, lng: 105.5 }, areas, 1)).toBeNull()
    expect(SELECT_POLICY.maxGapKm).toBe(30)
  })
  test('district areas never take a point', () => {
    expect(provinceOf({ lat: 10.15, lng: 106.15 }, areas)?.id).toBe('east')
  })
})

describe('venuesForArea', () => {
  const venues = [
    at(10.5, 105.5),
    at(10.5, 106.01),
    at(11.1, 106.45),
    at(10.15, 106.15),
    at(10.12, 105.12),
    at(10.28, 105.28),
    at(14, 100),
  ]
  test('provinces partition: each venue in one province run', () => {
    expect(venuesForArea(venues, west, areas)).toEqual([venues[0], venues[4], venues[5]])
    expect(venuesForArea(venues, east, areas)).toEqual([venues[1], venues[3]])
    expect(venuesForArea(venues, city, areas)).toEqual([venues[2]])
  })
  test('a district takes its box, or its polygon when it has one', () => {
    expect(venuesForArea(venues, district, areas)).toEqual([venues[3]])
    expect(venuesForArea(venues, shaped, areas)).toEqual([venues[4]])
  })
  test('countByProvince counts the unplaced as none', () => {
    expect(countByProvince(venues, areas)).toEqual({ west: 3, east: 2, city: 1, none: 1 })
  })
})

describe('with the configured areas', () => {
  const real = loadAreas()
  const provinces = real.filter((a) => a.kind === 'province' || a.kind === 'city')

  test('property: every point in Vietnam goes to at most one province run', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 8.3, max: 23.4, noNaN: true }),
        fc.double({ min: 102.1, max: 109.5, noNaN: true }),
        (lat, lng) => {
          const v = [at(lat, lng)]
          const taken = provinces.filter((a) => venuesForArea(v, a, real).length === 1)
          expect(taken.length).toBeLessThanOrEqual(1)
          expect(taken[0]?.id ?? null).toBe(provinceOf({ lat, lng }, real)?.id ?? null)
        },
      ),
      { numRuns: 200 },
    )
  })

  test('central Hanoi and Ho Chi Minh City land in their own areas', () => {
    expect(provinceOf({ lat: 21.0285, lng: 105.8542 }, real)?.id).toBe('ha-noi')
    expect(provinceOf({ lat: 10.7769, lng: 106.7009 }, real)?.id).toBe('ho-chi-minh-city')
  })
})
