import { describe, expect, test } from 'vitest'
import { aggregateCoverage, emptyCounts, type CoverageReport } from '@scm/core'
import { loadAreas } from '@scm/crawler'
import { coverageClassifier, coverageTable } from '../src/coverage'
import { seoAreaClassifier } from '../src/seo'
import { directoryHosts } from '../src/registry'

/* The worker's side of coverage (ADR 0036): province attribution, labels, the printed table. */

const classifier = coverageClassifier({ 'thegioithethao.vn': 'thegioithethao' })

describe('coverageClassifier', () => {
  test('the address wins, including former provinces', () => {
    expect(
      classifier.provinceOf({ address: '12 Nguyen Van Linh, Quan 7, TP.HCM', location: null }),
    ).toEqual({ provinceId: 'ho-chi-minh-city', basis: 'address' })
    // A pin in Hanoi does not override an address that names a province.
    expect(
      classifier.provinceOf({
        address: '12 Nguyen Van Linh, Quan 7, TP.HCM',
        location: { lat: 21.03, lng: 105.85 },
      }),
    ).toMatchObject({ provinceId: 'ho-chi-minh-city', basis: 'address' })
  })

  test('the pin places what the address cannot; nothing places a pin abroad', () => {
    const byPin = classifier.provinceOf({
      address: 'somewhere',
      location: { lat: 21.03, lng: 105.85 },
    })
    expect(byPin?.basis).toBe('location')
    expect(byPin?.provinceId).toMatch(/^[a-z0-9-]+$/)
    expect(classifier.provinceOf({ address: null, location: { lat: 48.85, lng: 2.35 } })).toBeNull()
    expect(classifier.provinceOf({ address: null, location: null })).toBeNull()
  })

  test('a pin in overlapping boxes goes where the extract and SEO pages put it (ADR 0046)', () => {
    // Central Ho Chi Minh City: the Dong Thap box overlaps it and is smaller.
    const pin = { lat: 10.7769, lng: 106.7009 }
    expect(classifier.provinceOf({ address: null, location: pin })).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'location',
    })
    const areas = loadAreas()
    for (const location of [pin, { lat: 21.03, lng: 105.85 }, { lat: 16.05, lng: 108.2 }]) {
      expect(classifier.provinceOf({ address: null, location })?.provinceId).toBe(
        seoAreaClassifier(areas).placeOf({ address: null, location })?.provinceId,
      )
    }
  })

  test('directory labels from the registry hosts', () => {
    expect(classifier.labelOf('directory_site', 'thegioithethao.vn')).toBe('thegioithethao')
    expect(classifier.labelOf('osm', null)).toBe('osm')
    expect(
      directoryHosts([
        { id: 'a', candidateSource: 'directory_site', baseUrl: 'https://www.a.vn' },
        { id: 'b', candidateSource: 'directory_site', baseUrl: null },
        { id: 'c', candidateSource: 'web_page', baseUrl: 'https://c.vn' },
        { id: 'd', candidateSource: 'directory_site', baseUrl: 'not a url' },
      ] as never),
    ).toEqual({ 'a.vn': 'a' })
  })
})

const sportRow = (provinceId: string, sport: 'tennis' | 'badminton', venues: number) => ({
  provinceId,
  sport,
  venues,
  publishable: venues,
  withPrice: 0,
  withCourts: 0,
  withSurface: 0,
  withCover: 0,
  withContact: 0,
})

describe('coverageTable', () => {
  test('never refreshed', () => {
    const r: CoverageReport = {
      asOf: null,
      provinceId: 'ha-noi',
      totals: emptyCounts(),
      sources: [],
      provinces: [],
      overlap: [],
      sports: [],
    }
    const text = coverageTable(r)
    expect(text).toMatch(/^coverage: ha-noi {2}as of never/)
    expect(text).toMatch(/^all\s+0\s+-/m)
    expect(text).not.toMatch(/^province/m)
    expect(text).toMatch(/placed: 0\/0/)
    expect(text).toMatch(/names: 0 from sources, 0 generated labels/)
    // Generated labels are counted apart (ADR 0040).
    const named = coverageTable({
      ...r,
      totals: { ...emptyCounts(), venues: 5, generatedNames: 3 },
    })
    expect(named).toMatch(/names: 2 from sources, 3 generated labels/)
  })

  test('shares, provinces and overlap', () => {
    const { stats, overlap } = aggregateCoverage([
      {
        venueId: 'a',
        provinceId: 'ha-noi',
        provinceBasis: 'address',
        hasPrice: true,
        hasPhone: false,
        hasZalo: false,
        locationPrecision: 'precise',
        hasHours: false,
        photoCount: 0,
        venueStatus: 'verified',
        nameSource: 'observed',
        sourceCount: 2,
        sources: ['osm', 'toplist'].map((sourceLabel) => ({
          sourceLabel,
          gavePrice: sourceLabel === 'toplist',
          gavePhone: false,
          gaveZalo: false,
          gaveLocation: true,
          gaveHours: false,
          gavePhoto: false,
        })),
      },
    ])
    const all = stats.find((s) => s.provinceId === '*' && s.sourceLabel === '*')!
    const text = coverageTable({
      asOf: '2026-12-08T00:00:00.000Z',
      provinceId: null,
      totals: all,
      sources: stats
        .filter((s) => s.provinceId === '*' && s.sourceLabel !== '*')
        .map(({ provinceId: _p, ...s }) => s),
      provinces: stats
        .filter((s) => s.provinceId !== '*' && s.sourceLabel === '*')
        .map(({ sourceLabel: _l, ...s }) => s),
      overlap: overlap.filter((o) => o.provinceId === '*').map(({ provinceId: _p, ...o }) => o),
      sports: [
        sportRow('*', 'tennis', 3),
        sportRow('*', 'badminton', 0),
        sportRow('ha-noi', 'tennis', 2),
        sportRow('ha-noi', 'badminton', 0),
      ],
    })
    expect(text).toMatch(/^sport\s+venues\s+shown\s+price\s+courts/m)
    expect(text).toMatch(/^tennis\s+3\s+3\s+0%/m)
    expect(text).toMatch(/^venues by sport\s+tennis\s+badminton$/m)
    expect(text).toMatch(/^ha-noi\s+2\s+0$/m)
    expect(text).toMatch(/^coverage: vietnam {2}as of 2026-12-08/)
    expect(text).toMatch(/^all\s+1\s+100%\s+0%/m)
    expect(text).toMatch(/^toplist\s+1\s+100%/m)
    expect(text).toMatch(/^ha-noi\s+1/m)
    expect(text).toMatch(/^osm\s+toplist\s+1$/m)
  })
})

describe('adaptive schedule parity (crawler and core copies)', () => {
  test('property: same bounds and same adapted state for any history', async () => {
    const fc = (await import('fast-check')).default
    const core = await import('@scm/core')
    const crawler = await import('@scm/crawler')
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: -5, max: 4000 }), fc.double({ noNaN: false })),
        fc.record({
          recrawlMinHours: fc.option(fc.integer({ min: -2, max: 100_000 }), { nil: undefined }),
          recrawlMaxHours: fc.option(fc.integer({ min: -2, max: 100_000 }), { nil: undefined }),
        }),
        fc.array(fc.tuple(fc.constantFrom('r1', 'r2', 'r3'), fc.boolean()), { maxLength: 12 }),
        fc.integer({ min: 0, max: 100 }),
        (days, settings, steps, priority) => {
          const a = core.recrawlBounds(days, settings)
          const b = crawler.recrawlBounds(days, settings)
          expect(a).toEqual(b)
          let sa = { ...core.INITIAL_ADAPT_STATE, priority }
          let sb = { ...crawler.INITIAL_ADAPT_STATE, priority }
          for (const [i, [runId, changed]] of steps.entries()) {
            const now = new Date(Date.UTC(2026, 11, 8) + i * 3_600_000)
            const ra = core.adaptRecrawl(sa, { runId, changed, bounds: a, now })
            const rb = crawler.adaptRecrawl(sb, { runId, changed, bounds: b, now })
            expect(ra).toEqual(rb)
            expect(core.currentHours(ra.state, a)).toBe(crawler.currentHours(rb.state, b))
            sa = { ...ra.state, priority: ra.state.priority ?? priority }
            sb = { ...rb.state, priority: rb.state.priority ?? priority }
          }
        },
      ),
    )
  })
})
