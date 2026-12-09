import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { SourceKind } from '@scm/contract'
import {
  adaptRecrawl,
  aggregateCoverage,
  coverageDigest,
  currentHours,
  dueAfter,
  hostOfRef,
  INITIAL_ADAPT_STATE,
  locationPrecision,
  recrawlBounds,
  sourceLabeler,
  venueCoverage,
  type CoverageClassifier,
  type VenueCoverage,
  type VenueCoverageInput,
} from '../../src/crawl-coverage/domain'

const labelOf = sourceLabeler({ 'thegioithethao.vn': 'thegioithethao', 'bad.vn': 'Not A Slug' })
const classifier: CoverageClassifier = {
  provinceOf: ({ address, location }) =>
    address?.includes('Ha Noi')
      ? { provinceId: 'ha-noi', basis: 'address' }
      : location
        ? { provinceId: 'ho-chi-minh', basis: 'location' }
        : null,
  labelOf,
}

const input = (over: Partial<VenueCoverageInput> = {}): VenueCoverageInput => ({
  venueId: 'v1',
  status: 'unverified',
  facts: [],
  references: [],
  contributions: [],
  ...over,
})

describe('locationPrecision', () => {
  test.each([
    [undefined, 'none'],
    [null, 'none'],
    ['x', 'none'],
    [{ lat: 'a', lng: 1 }, 'none'],
    [{ lat: Number.NaN, lng: 1 }, 'none'],
    [{ lat: 10, lng: 106, accuracyM: null }, 'unknown'],
    [{ lat: 10, lng: 106 }, 'unknown'],
    [{ lat: 10, lng: 106, accuracyM: -1 }, 'unknown'],
    [{ lat: 10, lng: 106, accuracyM: 15 }, 'precise'],
    [{ lat: 10, lng: 106, accuracyM: 100 }, 'precise'],
    [{ lat: 10, lng: 106, accuracyM: 101 }, 'approximate'],
    [{ lat: 10, lng: 106, accuracyM: 1000 }, 'approximate'],
    [{ lat: 10, lng: 106, accuracyM: 5000 }, 'coarse'],
  ])('%j -> %s', (value, expected) => {
    expect(locationPrecision(value)).toBe(expected)
  })
})

describe('labels and hosts', () => {
  test('directories by registry host, others by kind; bad ids fall back', () => {
    expect(labelOf('directory_site', 'thegioithethao.vn')).toBe('thegioithethao')
    expect(labelOf('directory_site', 'www.thegioithethao.vn')).toBe('thegioithethao')
    expect(labelOf('directory_site', 'other.vn')).toBe('directory_site')
    expect(labelOf('directory_site', null)).toBe('directory_site')
    expect(labelOf('directory_site', 'bad.vn')).toBe('directory_site')
    expect(labelOf('osm', 'thegioithethao.vn')).toBe('osm')
    expect(sourceLabeler()('owner', null)).toBe('owner')
  })
  test.each([
    ['https://www.thegioithethao.vn/a-f-1', 'thegioithethao.vn'],
    ['http://user@host.vn:8080/x', 'host.vn'],
    ['HTTPS://Example.VN?q=1', 'example.vn'],
    ['node/123', null],
    ['  https://a.vn  ', 'a.vn'],
  ])('hostOfRef(%s) = %s', (ref, host) => {
    expect(hostOfRef(ref)).toBe(host)
  })
})

describe('venueCoverage', () => {
  test('an empty venue: unknown province, nothing known', () => {
    const v = venueCoverage(input(), classifier)
    expect(v).toEqual({
      venueId: 'v1',
      provinceId: 'unknown',
      provinceBasis: 'none',
      hasPrice: false,
      hasPhone: false,
      hasZalo: false,
      locationPrecision: 'none',
      hasHours: false,
      photoCount: 0,
      venueStatus: 'unverified',
      nameSource: 'observed',
      sourceCount: 0,
      sources: [],
    })
  })

  test('a venue named by a generated label is counted apart (ADR 0040)', () => {
    expect(venueCoverage(input({ nameSource: 'generated' }), classifier).nameSource).toBe(
      'generated',
    )
    const rows = [
      venueCoverage(input({ nameSource: 'generated' }), classifier),
      venueCoverage({ ...input(), venueId: 'v2' }, classifier),
    ]
    const agg = aggregateCoverage(rows)
    const all = agg.stats.find((s) => s.provinceId === '*' && s.sourceLabel === '*')!
    expect(all).toMatchObject({ venues: 2, generatedNames: 1 })
  })

  test('facts, province by address, sources and what each gave', () => {
    const v = venueCoverage(
      input({
        status: 'verified',
        facts: [
          { field: 'address', value: '5 Kim Ma, Ha Noi' },
          { field: 'location', value: { lat: 21, lng: 105.8, accuracyM: 500 } },
          { field: 'price', value: {} },
          { field: 'price', value: {} },
          { field: 'phone', value: '+84900100001' },
          { field: 'zalo', value: '+84900100001' },
          { field: 'opening_hours', value: [] },
          { field: 'photo', value: 'https://a' },
          { field: 'photo', value: 'https://b' },
        ],
        references: [
          { source: 'osm', host: null },
          { source: 'directory_site', host: 'thegioithethao.vn' },
        ],
        contributions: [
          { field: 'location', source: 'osm', host: null },
          { field: 'price', source: 'directory_site', host: 'thegioithethao.vn' },
          { field: 'photo', source: 'directory_site', host: 'thegioithethao.vn' },
          { field: 'opening_hours', source: 'directory_site', host: 'thegioithethao.vn' },
          { field: 'phone', source: 'facebook_page', host: 'facebook.com' },
          { field: 'zalo', source: 'facebook_page', host: 'facebook.com' },
          { field: 'name', source: 'facebook_page', host: 'facebook.com' },
        ],
      }),
      classifier,
    )
    expect(v).toMatchObject({
      provinceId: 'ha-noi',
      provinceBasis: 'address',
      hasPrice: true,
      hasPhone: true,
      hasZalo: true,
      locationPrecision: 'approximate',
      hasHours: true,
      photoCount: 2,
      venueStatus: 'verified',
      sourceCount: 3,
    })
    expect(v.sources.map((s) => s.sourceLabel)).toEqual(['facebook_page', 'osm', 'thegioithethao'])
    expect(v.sources[0]).toMatchObject({ gavePhone: true, gaveZalo: true, gavePrice: false })
    expect(v.sources[1]).toMatchObject({ gaveLocation: true, gavePrice: false })
    expect(v.sources[2]).toMatchObject({ gavePrice: true, gavePhoto: true, gaveHours: true })
  })

  test('province by pin; a blank address is no address; bad province ids are unknown', () => {
    expect(
      venueCoverage(
        input({
          facts: [
            { field: 'address', value: '   ' },
            { field: 'location', value: { lat: 10, lng: 106, accuracyM: 10 } },
          ],
        }),
        classifier,
      ),
    ).toMatchObject({ provinceId: 'ho-chi-minh', provinceBasis: 'location' })
    for (const provinceId of ['Bad Id', 'unknown', '']) {
      const odd: CoverageClassifier = {
        ...classifier,
        provinceOf: () => ({ provinceId, basis: 'address' }),
      }
      expect(venueCoverage(input(), odd)).toMatchObject({
        provinceId: 'unknown',
        provinceBasis: 'none',
      })
    }
  })

  test('a classifier label that is not a slug is grouped as "other"', () => {
    const odd: CoverageClassifier = { ...classifier, labelOf: () => 'Bad Label' }
    const v = venueCoverage(input({ references: [{ source: 'osm', host: null }] }), odd)
    expect(v.sources.map((s) => s.sourceLabel)).toEqual(['other'])
  })

  test('digest: equal rows, equal digests', () => {
    const a = venueCoverage(input({ references: [{ source: 'osm', host: null }] }), classifier)
    const b = venueCoverage(input({ references: [{ source: 'osm', host: null }] }), classifier)
    expect(coverageDigest(a)).toBe(coverageDigest(b))
    expect(coverageDigest({ ...a, hasPrice: true })).not.toBe(coverageDigest(a))
  })
})

describe('aggregateCoverage', () => {
  const row = (over: Partial<VenueCoverage>): VenueCoverage => ({
    venueId: 'v',
    provinceId: 'ha-noi',
    provinceBasis: 'address',
    hasPrice: false,
    hasPhone: false,
    hasZalo: false,
    locationPrecision: 'none',
    hasHours: false,
    photoCount: 0,
    venueStatus: 'unverified',
    nameSource: 'observed',
    sourceCount: 0,
    sources: [],
    ...over,
  })
  const src = (sourceLabel: string, over = {}) => ({
    sourceLabel,
    gavePrice: false,
    gavePhone: false,
    gaveZalo: false,
    gaveLocation: false,
    gaveHours: false,
    gavePhoto: false,
    ...over,
  })

  test('no venues: the nationwide row with zeros', () => {
    const { stats, overlap } = aggregateCoverage([])
    expect(stats).toHaveLength(1)
    expect(stats[0]).toMatchObject({ provinceId: '*', sourceLabel: '*', venues: 0 })
    expect(overlap).toEqual([])
  })

  test('totals, per-source counts, unique venues and overlap', () => {
    const { stats, overlap } = aggregateCoverage([
      row({
        venueId: 'a',
        hasPrice: true,
        locationPrecision: 'precise',
        venueStatus: 'verified',
        sourceCount: 2,
        sources: [src('osm', { gaveLocation: true }), src('toplist', { gavePrice: true })],
      }),
      row({
        venueId: 'b',
        provinceId: 'unknown',
        provinceBasis: 'none',
        photoCount: 1,
        locationPrecision: 'coarse',
        sourceCount: 1,
        sources: [src('toplist', { gavePhoto: true, gaveLocation: true })],
      }),
      row({
        venueId: 'c',
        provinceBasis: 'location',
        hasHours: true,
        hasPhone: true,
        hasZalo: true,
        locationPrecision: 'unknown',
        sourceCount: 0,
      }),
    ])
    const get = (p: string, l: string) =>
      stats.find((s) => s.provinceId === p && s.sourceLabel === l)
    expect(get('*', '*')).toMatchObject({
      venues: 3,
      withPrice: 1,
      withLocation: 3,
      locationPrecise: 1,
      locationCoarse: 1,
      locationUnknown: 1,
      withPhotos: 1,
      withHours: 1,
      withPhone: 1,
      withZalo: 1,
      verified: 1,
      multiSource: 1,
      uniqueVenues: 1,
      placedByAddress: 1,
      placedByLocation: 1,
    })
    expect(get('*', 'toplist')).toMatchObject({
      venues: 2,
      withPrice: 1,
      withPhotos: 1,
      uniqueVenues: 1,
      withLocation: 1,
      locationCoarse: 1,
    })
    expect(get('*', 'osm')).toMatchObject({
      venues: 1,
      withLocation: 1,
      locationPrecise: 1,
      uniqueVenues: 0,
    })
    expect(get('ha-noi', '*')).toMatchObject({ venues: 2 })
    expect(get('unknown', 'toplist')).toMatchObject({ venues: 1 })
    expect(overlap).toEqual([
      { provinceId: '*', sourceA: 'osm', sourceB: 'toplist', venues: 1 },
      { provinceId: 'ha-noi', sourceA: 'osm', sourceB: 'toplist', venues: 1 },
    ])
  })

  test('property: invariants of the counts', () => {
    const label = fc.constantFrom('osm', 'web_page', 'toplist', 'owner')
    const arb = fc.array(
      fc.record({
        provinceId: fc.constantFrom('ha-noi', 'unknown', 'hue'),
        locationPrecision: fc.constantFrom('none', 'precise', 'approximate', 'coarse', 'unknown'),
        hasPrice: fc.boolean(),
        photoCount: fc.nat(2),
        labels: fc.uniqueArray(label, { maxLength: 4 }),
      }),
      { maxLength: 30 },
    )
    fc.assert(
      fc.property(arb, (list) => {
        const rows = list.map((v, i) =>
          row({
            venueId: `v${i}`,
            provinceId: v.provinceId,
            provinceBasis: v.provinceId === 'unknown' ? 'none' : 'address',
            locationPrecision: v.locationPrecision as VenueCoverage['locationPrecision'],
            hasPrice: v.hasPrice,
            photoCount: v.photoCount,
            sourceCount: v.labels.length,
            sources: [...v.labels].sort().map((l) => src(l, { gaveLocation: true })),
          }),
        )
        const { stats, overlap } = aggregateCoverage(rows)
        const total = stats.find((s) => s.provinceId === '*' && s.sourceLabel === '*')!
        expect(total.venues).toBe(rows.length)
        // Provinces add up to the nation.
        const provinces = stats.filter((s) => s.provinceId !== '*' && s.sourceLabel === '*')
        expect(provinces.reduce((n, s) => n + s.venues, 0)).toBe(total.venues)
        for (const s of stats) {
          expect(
            s.locationPrecise + s.locationApproximate + s.locationCoarse + s.locationUnknown,
          ).toBe(s.withLocation)
          expect(s.withLocation).toBeLessThanOrEqual(s.venues)
          expect(s.uniqueVenues).toBeLessThanOrEqual(s.venues)
        }
        // A pair never overlaps more than either side knows.
        for (const o of overlap) {
          const a = stats.find((s) => s.provinceId === o.provinceId && s.sourceLabel === o.sourceA)!
          const b = stats.find((s) => s.provinceId === o.provinceId && s.sourceLabel === o.sourceB)!
          expect(o.venues).toBeLessThanOrEqual(Math.min(a.venues, b.venues))
          expect(o.sourceA < o.sourceB).toBe(true)
        }
      }),
    )
  })
})

describe('schedule (the Postgres stores use this copy)', () => {
  test('same policy as the crawler: bounds, adapt, due', () => {
    const b = recrawlBounds(30)
    expect(b).toEqual({ baseHours: 720, minHours: 24, maxHours: 2880 })
    const r = adaptRecrawl(
      { ...INITIAL_ADAPT_STATE, priority: 95 },
      { runId: 'r', changed: true, bounds: b, now: new Date(0) },
    )
    expect(r.state).toMatchObject({ recrawlHours: 360, priority: 100, changeCount: 1 })
    expect(
      adaptRecrawl(r.state, { runId: 'r', changed: false, bounds: b, now: new Date(0) }).write,
    ).toBe(false)
    const up = adaptRecrawl(
      adaptRecrawl(INITIAL_ADAPT_STATE, { runId: 'q', changed: false, bounds: b, now: new Date(0) })
        .state,
      { runId: 'q', changed: true, bounds: b, now: new Date(0) },
    )
    expect(up.state).toMatchObject({ recrawlHours: 360, adaptChanged: true })
    expect(currentHours({ recrawlHours: null }, b)).toBe(720)
    expect(dueAfter(null, 1, new Date(0))).toBe('1970-01-01T01:00:00.000Z')
    expect(dueAfter('bad', 1, new Date(0))).toBe('1970-01-01T01:00:00.000Z')
    expect(recrawlBounds(Number.NaN, { recrawlMinHours: 2, recrawlMaxHours: 99_999 })).toEqual({
      baseHours: 720,
      minHours: 2,
      maxHours: 87_600,
    })
  })
})

// Types only: SourceKind is the contract's.
const _kinds: SourceKind[] = ['osm']
void _kinds
