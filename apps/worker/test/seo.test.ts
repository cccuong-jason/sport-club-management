import type { SeoIndexingReport } from '@scm/core'
import { describe, expect, test } from 'vitest'
import { loadWards, type WardBoundaries } from '@scm/crawler'
import { seoAreaClassifier, seoTable } from '../src/seo'

/*
 * Placement for SEO pages (ADR 0043): province like coverage, a ward only from current
 * addresses that the official ward list knows (ADR 0046). Vietnamese from code points.
 */

const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

const classifier = seoAreaClassifier()
const place = (address: string | null, location: { lat: number; lng: number } | null = null) =>
  classifier.placeOf({ address, location })

describe('seoAreaClassifier', () => {
  test('two-level address: province and the official ward', () => {
    expect(place('12 Bach Dang, Phuong Tan My, Thanh pho Ho Chi Minh')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: vi('T{e2}n M{1ef9}'),
      wardSlug: null,
      wardBasis: 'address',
    })
    expect(place('Xa An Phu, Tinh An Giang')).toEqual({
      provinceId: 'an-giang',
      basis: 'address',
      ward: vi('An Ph{fa}'),
      wardSlug: null,
      wardBasis: 'address',
    })
  })

  test('a ward the official list does not know gives the province only', () => {
    expect(place('Phuong Nowhere, Thanh pho Ho Chi Minh')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: null,
    })
  })

  test('names that fold alike in one province: the accented spelling and a code slug', () => {
    expect(place(vi('X{e3} Th{1ea1}nh An, TP. H{1ed3} Ch{ed} Minh'))).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: vi('Th{1ea1}nh An'),
      wardSlug: 'thanh-an-27676',
      wardBasis: 'address',
    })
    // Unaccented, it may mean either unit: province only.
    expect(place('Xa Thanh An, TP. Ho Chi Minh')).toMatchObject({ ward: null })
  })

  test('no province written: a ward unique in the country places it, unless the pin disagrees', () => {
    expect(place('Phuong Ben Thanh')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: vi('B{1ebf}n Th{e0}nh'),
      wardSlug: null,
      wardBasis: 'address',
    })
    expect(place('Phuong Ben Thanh', { lat: 10.7769, lng: 106.7009 })).toMatchObject({
      basis: 'address',
    })
    expect(place('Phuong Ben Thanh', { lat: 21.03, lng: 105.85 })).toEqual({
      provinceId: 'ha-noi',
      basis: 'location',
      ward: null,
    })
  })

  test('a former ward goes to the unit the 2025 resolution made of it (mapping)', () => {
    // Resolution 1685/NQ-UBTVQH15: the whole of Tan Phong (District 7) went into Tan Hung.
    expect(place('P. Tan Phong, Q.7, TP.HCM')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: vi('T{e2}n H{1b0}ng'),
      wardSlug: null,
      wardBasis: 'mapping',
    })
    // A numbered ward with its district; Ward 4 of District 3 was split: province only.
    expect(place('12 Vo Van Tan, Phuong 1, Quan 3, TP.HCM')).toMatchObject({
      ward: vi('B{e0}n C{1edd}'),
      wardBasis: 'mapping',
    })
    expect(place('Phuong 4, Quan 3, TP.HCM')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: null,
    })
  })

  test('without the mapping, a former ward gives the province only', () => {
    expect(
      seoAreaClassifier(undefined, { mapping: null }).placeOf({
        address: 'P. Tan Phong, Q.7, TP.HCM',
        location: null,
      }),
    ).toEqual({ provinceId: 'ho-chi-minh-city', basis: 'address', ward: null })
  })

  test('a numbered ward without its district names nothing', () => {
    expect(place('Phuong 5, Ho Chi Minh')).toMatchObject({
      provinceId: 'ho-chi-minh-city',
      ward: null,
    })
  })

  test('no address province: by the pin, without a ward', () => {
    expect(place(null, { lat: 21.03, lng: 105.85 })).toEqual({
      provinceId: 'ha-noi',
      basis: 'location',
      ward: null,
    })
    expect(place('Phuong Tan My', { lat: 21.03, lng: 105.85 })).toMatchObject({
      provinceId: 'ha-noi',
      ward: null,
    })
  })

  test('a pin in overlapping boxes goes where the extract puts it (deepest inside)', () => {
    // Central Ho Chi Minh City also lies in the Dong Thap and Tay Ninh boxes.
    expect(place(null, { lat: 10.7769, lng: 106.7009 })).toMatchObject({
      provinceId: 'ho-chi-minh-city',
    })
  })

  test('a foreign address is not placed by its pin', () => {
    expect(place('Phnom Penh, Cambodia', { lat: 10.7769, lng: 106.7009 })).toBeNull()
  })

  test('nothing to go by, or abroad', () => {
    expect(place(null, null)).toBeNull()
    expect(place(null, { lat: 48.85, lng: 2.35 })).toBeNull()
  })
})

describe('seoAreaClassifier with OSM outlines', () => {
  const hoanKiem = vi('Ho{e0}n Ki{1ebf}m')
  const unit = loadWards().units.find((u) => u.provinceId === 'ha-noi' && u.name === hoanKiem)!
  const calls: { lat: number; lng: number; margin: number }[] = []
  const boundaries: WardBoundaries = {
    size: 1,
    md5: 'c'.repeat(32),
    touches: () => true,
    unitAt(p, margin) {
      calls.push({ lat: p.lat, lng: p.lng, margin })
      return p.lat > 21 && p.lat < 21.1 ? unit : null
    },
  }
  const withOutlines = seoAreaClassifier(undefined, { boundaries })
  const pin = (lat: number, lng: number, over: { precise?: boolean; accuracyM?: number } = {}) => ({
    lat,
    lng,
    precise: true,
    accuracyM: null,
    ...over,
  })

  test('the version names the outlines: a new extract places every venue again', () => {
    expect(withOutlines.version).toBe(`wards-v2+mapping-v1+osm-${'c'.repeat(32)}`)
    expect(seoAreaClassifier().version).toBe('wards-v2+mapping-v1')
  })

  test('a precise pin inside an outline of the placed province gives its ward', () => {
    expect(withOutlines.placeOf({ address: null, location: pin(21.03, 105.85) })).toEqual({
      provinceId: 'ha-noi',
      basis: 'location',
      ward: hoanKiem,
      wardSlug: null,
      wardBasis: 'boundary',
    })
    // The margin is the pin's accuracy, at least 20 m.
    calls.length = 0
    withOutlines.placeOf({ address: null, location: pin(21.03, 105.85, { accuracyM: 80 }) })
    withOutlines.placeOf({ address: null, location: pin(21.03, 105.85, { accuracyM: 5 }) })
    expect(calls.map((c) => c.margin)).toEqual([80, 20])
  })

  test('an imprecise pin, or an outline in another province, places no ward', () => {
    expect(
      withOutlines.placeOf({ address: null, location: pin(21.03, 105.85, { precise: false }) }),
    ).toMatchObject({ ward: null })
    expect(
      withOutlines.placeOf({ address: 'Thanh pho Ho Chi Minh', location: pin(21.03, 105.85) }),
    ).toEqual({ provinceId: 'ho-chi-minh-city', basis: 'address', ward: null })
  })

  test('an address naming a current ward wins over the outline', () => {
    expect(
      withOutlines.placeOf({
        address: 'Phuong Cua Nam, Ha Noi',
        location: pin(21.03, 105.85),
      }),
    ).toMatchObject({ ward: vi('C{1eed}a Nam'), wardBasis: 'address' })
  })
})

describe('seoTable', () => {
  test('rows per province, totals, areas, slugs and sitemap files', () => {
    const report: SeoIndexingReport = {
      provinces: [
        {
          provinceId: 'ha-noi',
          venues: 10,
          indexable: 7,
          noindex: 3,
          reasons: { generated_single_source: 2, thin: 1 },
          withWard: 4,
          wards: 2,
        },
      ],
      totals: {
        venues: 10,
        indexable: 7,
        noindex: 3,
        reasons: { generated_single_source: 2, thin: 1 },
        withWard: 4,
        wards: 2,
      },
      areas: { provinces: 1, wards: 2, indexableProvinces: 1, indexableWards: 1 },
      slugs: { venues: 10, generatedLabels: 3, history: 12 },
      wardBases: { address: 2, boundary: 1, mapping: 1 },
    }
    const out = seoTable(report, { files: 1, perFile: 25_000 })
    expect(out).toContain(
      'province  venues  index  noindex  possibly-closed  generated-single-source  thin  ward  wards',
    )
    expect(out).toMatch(/ha-noi\s+10\s+7\s+3\s+0\s+2\s+1\s+4\s+2/)
    expect(out).toMatch(/^all\s+10/m)
    expect(out).toContain('areas: 1/1 provinces and 1/2 wards indexable')
    expect(out).toContain('wards by: address 2, OSM outline 1, former-ward mapping 1')
    expect(out).toContain('slugs: 10 venues (3 from generated labels), 12 history rows')
    expect(out).toContain('sitemap: 1 venue files of at most 25000 venues')
  })
})
