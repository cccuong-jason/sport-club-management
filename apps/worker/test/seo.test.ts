import type { SeoIndexingReport } from '@scm/core'
import { describe, expect, test } from 'vitest'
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
    })
    expect(place('Xa An Phu, Tinh An Giang')).toEqual({
      provinceId: 'an-giang',
      basis: 'address',
      ward: vi('An Ph{fa}'),
      wardSlug: null,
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

  test('an address with a former district gives the province only', () => {
    expect(place('P. Tan Phong, Q.7, TP.HCM')).toEqual({
      provinceId: 'ho-chi-minh-city',
      basis: 'address',
      ward: null,
    })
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
    }
    const out = seoTable(report, { files: 1, perFile: 25_000 })
    expect(out).toContain(
      'province  venues  index  noindex  possibly-closed  generated-single-source  thin  ward  wards',
    )
    expect(out).toMatch(/ha-noi\s+10\s+7\s+3\s+0\s+2\s+1\s+4\s+2/)
    expect(out).toMatch(/^all\s+10/m)
    expect(out).toContain('areas: 1/1 provinces and 1/2 wards indexable')
    expect(out).toContain('slugs: 10 venues (3 from generated labels), 12 history rows')
    expect(out).toContain('sitemap: 1 venue files of at most 25000 venues')
  })
})
