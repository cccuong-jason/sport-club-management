import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { VenueCandidate } from '@scm/contract'
import { loadAreas } from '../src/area'
import { labelledFields } from '../src/extract/labels'
import { parseAddress, provinceIndex, addressKey } from '../src/normalize/address'
import {
  complementHours,
  findPeakHours,
  parsePriceLine,
  priceDropReason,
  toPriceValues,
} from '../src/normalize/price'
import { defaultVietnamScope, haversineKm, vietnamGate, vietnamScope } from '../src/vietnam'
import cases from './fixtures/vietnam-cases.json'

const scope = defaultVietnamScope()

describe('vietnam scope', () => {
  test.each([
    ['Hanoi, Hoan Kiem', 21.0285, 105.8542],
    ['Ho Chi Minh City, District 7', 10.734, 106.7218],
    ['Da Nang', 16.0544, 108.2022],
    ['Can Tho', 10.0452, 105.7469],
    ['Lao Cai on the border river', 22.4856, 103.9707],
    ['Mong Cai near China', 21.524, 107.966],
    ['Ca Mau cape', 8.61, 104.73],
    ['Phu Quoc', 10.227, 103.967],
    ['Con Dao', 8.683, 106.609],
    ['Ly Son island', 15.385, 109.115],
    ['Bach Long Vi island', 20.135, 107.725],
    ['Hoang Sa archipelago', 16.53, 111.61],
    ['Truong Sa archipelago', 8.645, 111.92],
  ])('%s is in Vietnam', (_name, lat, lng) => {
    expect(scope.contains(lat, lng)).toBe(true)
  })

  test.each([
    ['Bangkok', 13.7563, 100.5018],
    ['Phnom Penh', 11.5564, 104.9282],
    ['Vientiane', 17.9757, 102.6331],
    ['Nanning', 22.817, 108.3665],
    ['Hong Kong', 22.3193, 114.1694],
    ['Manila', 14.5995, 120.9842],
    ['Kuala Lumpur', 3.139, 101.6869],
    ['Hainan, Haikou', 20.044, 110.1999],
    ['Open sea off Quy Nhon', 13.7, 110.4],
    ['Null island', 0, 0],
  ])('%s is outside', (_name, lat, lng) => {
    expect(scope.contains(lat, lng)).toBe(false)
  })

  test('non-finite coordinates are outside', () => {
    expect(scope.contains(Number.NaN, 106)).toBe(false)
    expect(scope.contains(10, Number.POSITIVE_INFINITY)).toBe(false)
  })

  test('distance is zero inside and grows outside', () => {
    expect(scope.distanceKm(21.0285, 105.8542)).toBe(0)
    const bangkok = scope.distanceKm(13.7563, 100.5018)
    expect(bangkok).toBeGreaterThan(200)
    expect(bangkok).toBeLessThan(600)
  })

  test('the outline box spans the mainland', () => {
    expect(scope.bbox.south).toBeLessThan(8.7)
    expect(scope.bbox.north).toBeGreaterThan(23.3)
    expect(scope.bbox.west).toBeLessThan(102.2)
    expect(scope.bbox.east).toBeGreaterThan(109.4)
  })

  test('touches: cells inside, across the coast, at sea and abroad', () => {
    expect(scope.touches({ south: 10.7, west: 106.7, north: 10.72, east: 106.72 })).toBe(true)
    // A cell over the Hoang Sa box with no corner on an island still touches.
    expect(scope.touches({ south: 16.0, west: 111.5, north: 16.1, east: 111.6 })).toBe(true)
    // A cell holding an island centre only.
    expect(scope.touches({ south: 15.37, west: 109.1, north: 15.4, east: 109.13 })).toBe(true)
    // A big cell whose corners are all abroad or at sea but which a border crosses.
    expect(scope.touches({ south: 22.0, west: 103.0, north: 23.8, east: 106.0 })).toBe(true)
    expect(scope.touches({ south: 13.6, west: 100.3, north: 13.9, east: 100.7 })).toBe(false)
    expect(scope.touches({ south: 13.5, west: 110.2, north: 13.8, east: 110.5 })).toBe(false)
  })

  test('the tolerance keeps coastal venues that the simplified outline cuts off', () => {
    const tiny = vietnamScope({
      toleranceKm: 2,
      polygons: [
        [
          [10, 106],
          [10, 107],
          [11, 107],
          [11, 106],
        ],
      ],
      islands: [],
      archipelagos: [],
    })
    expect(tiny.contains(10.5, 106.5)).toBe(true)
    expect(tiny.contains(10.5, 107.01)).toBe(true) // about 1.1 km east of the edge
    expect(tiny.contains(10.5, 107.05)).toBe(false) // about 5.5 km
    expect(tiny.distanceKm(10.5, 107.05)).toBeCloseTo(5.47, 1)
  })

  test('the boundary data is validated', () => {
    expect(() =>
      vietnamScope({ toleranceKm: 1, polygons: [], islands: [], archipelagos: [] }),
    ).toThrow()
    expect(() =>
      vietnamScope({
        toleranceKm: 50,
        polygons: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
          ],
        ],
        islands: [],
        archipelagos: [],
      }),
    ).toThrow()
  })

  test('haversine: one degree of latitude is about 111 km', () => {
    expect(haversineKm(10, 106, 11, 106)).toBeCloseTo(111.2, 0)
    expect(haversineKm(10, 106, 10, 106)).toBe(0)
  })

  test('property: points far outside the outline box are never inside (no island there)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: 60, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        (lat, lng) => {
          const far = lat < 0 || lat > 30 || lng < 95 || lng > 120
          if (far) expect(scope.contains(lat, lng)).toBe(false)
        },
      ),
    )
  })

  test('property: a point inside is at distance 0 or within the tolerance, or on an island', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 8, max: 23.5, noNaN: true }),
        fc.double({ min: 102, max: 110, noNaN: true }),
        (lat, lng) => {
          if (scope.contains(lat, lng)) {
            const onIsland = scope.distanceKm(lat, lng) > 1.5
            if (onIsland) expect(lng > 103 || lat < 11).toBe(true)
          } else {
            expect(scope.distanceKm(lat, lng)).toBeGreaterThan(0)
          }
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('vietnam gate', () => {
  const candidate = (obs: { field: string; value: unknown }[]): VenueCandidate =>
    ({
      source: 'web_page',
      sourceRef: 'https://example.vn/x',
      fetchedAt: '2026-12-05T00:00:00.000Z',
      observations: [{ field: 'name', value: 'X' }, ...obs].map((o) => ({
        ...o,
        source: 'web_page',
        sourceRef: 'https://example.vn/x',
        observedAt: '2026-12-05T00:00:00.000Z',
        fetchedAt: '2026-12-05T00:00:00.000Z',
        evidenceKey: null,
        extractor: 'rules-v2',
        extractorConfidence: 0.5,
      })),
    }) as unknown as VenueCandidate

  test('a location in Vietnam passes, abroad drops', () => {
    expect(
      vietnamGate(candidate([{ field: 'location', value: { lat: 10.73, lng: 106.72 } }])),
    ).toEqual({
      ok: true,
    })
    expect(
      vietnamGate(candidate([{ field: 'location', value: { lat: 13.75, lng: 100.5 } }]), scope),
    ).toEqual({ ok: false, reason: 'outside_vietnam' })
  })

  test('one location inside is enough when sources disagree', () => {
    expect(
      vietnamGate(
        candidate([
          { field: 'location', value: { lat: 13.75, lng: 100.5 } },
          { field: 'location', value: { lat: 21.03, lng: 105.85 } },
        ]),
      ),
    ).toEqual({ ok: true })
  })

  test('the location decides even when phones are foreign', () => {
    expect(
      vietnamGate(
        candidate([
          { field: 'location', value: { lat: 21.03, lng: 105.85 } },
          { field: 'phone', value: '+6621234567' },
        ]),
      ),
    ).toEqual({ ok: true })
  })

  test('without a location, only foreign phones drop', () => {
    expect(vietnamGate(candidate([{ field: 'phone', value: '+85512345678' }]))).toEqual({
      ok: false,
      reason: 'foreign_phone_only',
    })
    expect(
      vietnamGate(
        candidate([
          { field: 'phone', value: '+85512345678' },
          { field: 'zalo', value: '+84912345678' },
        ]),
      ),
    ).toEqual({ ok: true })
    expect(vietnamGate(candidate([]))).toEqual({ ok: true })
  })
})

describe('parseAddress', () => {
  test.each(cases.address.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(parseAddress(c.input)).toEqual(c.expected)
  })

  test('the index maps current names, English names, former provinces and unique localities', () => {
    const idx = provinceIndex(loadAreas())
    expect(idx.names.get('ho chi minh city')).toEqual({ id: 'ho-chi-minh-city', legacy: false })
    expect(idx.names.get('binh duong')).toEqual({ id: 'ho-chi-minh-city', legacy: true })
    // Every one of the 34 current units is in the index.
    const ids = new Set([...idx.names.values()].map((v) => v.id))
    expect(ids.size).toBeGreaterThanOrEqual(34)
  })

  test('a custom index without the province leaves it null', () => {
    const idx = provinceIndex([])
    expect(parseAddress('Phnom Penh', idx).provinceId).toBeNull()
    expect(parseAddress('', idx)).toEqual({
      street: null,
      ward: null,
      district: null,
      provinceId: null,
      legacyProvince: null,
      country: null,
    })
  })

  test('addressKey folds, drops punctuation and collapses spaces', () => {
    expect(addressKey('  Ba Ria - Vung Tau ')).toBe('ba ria vung tau')
    expect(addressKey('TP.HCM')).toBe('tp hcm')
  })
})

describe('labelledFields', () => {
  test.each(cases.labels.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(labelledFields(c.input)).toEqual(c.expected)
  })
})

describe('prices: units, ranges, peak and off-peak', () => {
  test.each(cases.priceValues.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const line = parsePriceLine(c.input)
    expect(line ? toPriceValues(line, null) : []).toEqual(c.expected)
  })

  test.each(cases.peak.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const line = parsePriceLine(c.line)!
    expect(toPriceValues(line, null, { peakHours: findPeakHours(c.page) })).toEqual(c.expected)
  })

  test('drop reasons say why a line gave no value', () => {
    const input = (id: string) => parsePriceLine(cases.priceValues.find((c) => c.id === id)!.input)!
    expect(priceDropReason(input('range-dropped'), null)).toBe('price_range')
    expect(priceDropReason(input('peak-without-hours'), null)).toBe('price_peak_without_hours')
    expect(priceDropReason(input('k-per-hour'), null)).toBeNull()
    expect(priceDropReason(parsePriceLine('san 7 6tr5/thang')!, 'hour')).toBe(
      'price_unit_unsupported',
    )
  })

  test('complementHours covers the day around the given ranges', () => {
    expect(complementHours([])).toEqual([{ from: '00:00', to: '24:00' }])
    expect(
      complementHours([
        { from: '17:00', to: '22:00' },
        { from: '05:00', to: '07:00' },
        { from: '20:00', to: '23:00' },
      ]),
    ).toEqual([
      { from: '00:00', to: '05:00' },
      { from: '07:00', to: '17:00' },
      { from: '23:00', to: '24:00' },
    ])
    expect(complementHours([{ from: '00:00', to: '24:00' }])).toEqual([])
  })

  test('property: peak ranges and their complement tile the day without overlap', () => {
    const hour = fc.integer({ min: 0, max: 23 })
    fc.assert(
      fc.property(fc.array(fc.tuple(hour, hour), { maxLength: 4 }), (pairs) => {
        const pad = (h: number) => `${String(h).padStart(2, '0')}:00`
        const ranges = pairs
          .filter(([a, b]) => a < b)
          .map(([a, b]) => ({ from: pad(a), to: pad(b) }))
        // Inputs are whole hours, so an hour grid is exact (and cheap enough for CI runners).
        const hourOf = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60
        const covered = new Array<number>(24).fill(0)
        for (const r of ranges) for (let h = hourOf(r.from); h < hourOf(r.to); h++) covered[h] = 1
        let overlap = false
        for (const r of complementHours(ranges)) {
          for (let h = hourOf(r.from); h < hourOf(r.to); h++) {
            if (covered[h] !== 0) overlap = true
            covered[h] = 2
          }
        }
        expect({ overlap, gaps: covered.filter((c) => c === 0).length }).toEqual({
          overlap: false,
          gaps: 0,
        })
      }),
    )
  })
})
