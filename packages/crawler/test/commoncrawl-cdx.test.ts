import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { Area, findArea, loadAreas } from '../src/area'
import {
  areaSlugs,
  cdxRecord,
  DEFAULT_URL_FILTER,
  judgeRecord,
  parseCdxLine,
  placesOf,
  selectForArea,
  surtHost,
  urlkeyInHost,
  urlSlug,
  type CdxRecord,
} from '../src/commoncrawl/cdx'
import { canonicalUrl } from '../src/registry'

const FILE = 'crawl-data/CC-MAIN-2026-47/segments/1/warc/CC-MAIN-1-00001.warc.gz'

const rec = (url: string, over: Partial<CdxRecord> = {}): CdxRecord => {
  const u = new URL(url)
  return {
    urlkey: `${surtHost(u.hostname)})${u.pathname}`,
    timestamp: '20261120101010',
    url,
    mime: 'text/html',
    status: '200',
    filename: FILE,
    offset: 100,
    length: 2000,
    charset: 'UTF-8',
    languages: 'vie',
    ...over,
  }
}

const areas = loadAreas()
const hanoi = findArea(areas, 'ha-noi')!
const hcmc = findArea(areas, 'ho-chi-minh-city')!
const district7 = findArea(areas, 'hcmc-district-7')!

describe('cdxRecord and parseCdxLine', () => {
  const raw = {
    url: 'https://a.vn/san-bong',
    filename: FILE,
    offset: '10',
    length: '20',
    status: '200',
    mime: 'text/html',
    'mime-detected': 'application/xhtml+xml',
    charset: 'UTF-8',
    languages: 'vie,eng',
    urlkey: 'vn,a)/san-bong',
    timestamp: '20261101000000',
  }

  test('reads a full record; the detected mime wins', () => {
    expect(cdxRecord(raw)).toEqual({
      urlkey: 'vn,a)/san-bong',
      timestamp: '20261101000000',
      url: 'https://a.vn/san-bong',
      mime: 'application/xhtml+xml',
      status: '200',
      filename: FILE,
      offset: 10,
      length: 20,
      charset: 'UTF-8',
      languages: 'vie,eng',
    })
  })

  test('numbers may come as numbers; optional fields default', () => {
    const r = cdxRecord({ url: 'https://a.vn/', filename: FILE, offset: 0, length: 5 }, 'k', '1')!
    expect(r).toMatchObject({ offset: 0, length: 5, mime: '', status: '', charset: null })
    expect(r.languages).toBeNull()
    expect(cdxRecord({ ...raw, 'mime-detected': undefined, mime: 'text/html' })!.mime).toBe(
      'text/html',
    )
  })

  test.each([
    ['no url', { url: undefined }],
    ['no filename', { filename: undefined }],
    ['no key', { urlkey: undefined }],
    ['no timestamp', { timestamp: undefined }],
    ['negative offset', { offset: '-1' }],
    ['fractional offset', { offset: '1.5' }],
    ['zero length', { length: '0' }],
    ['non-numeric length', { length: 'x' }],
    ['foreign path', { filename: 'https://evil.example/x.warc.gz' }],
    ['not a warc', { filename: 'crawl-data/CC-MAIN-2026-47/x.txt' }],
    ['object url', { url: { a: 1 } }],
  ])('rejects %s', (_, over) => {
    expect(cdxRecord({ ...raw, ...over } as Record<string, unknown>)).toBeNull()
  })

  test('a zipnum line: key, timestamp, JSON', () => {
    const line = `vn,a)/san-bong 20261101000000 ${JSON.stringify({ url: 'https://a.vn/san-bong', filename: FILE, offset: '1', length: '2' })}`
    expect(parseCdxLine(line)).toMatchObject({
      urlkey: 'vn,a)/san-bong',
      timestamp: '20261101000000',
      offset: 1,
    })
  })

  test.each(['', 'onlykey', 'key ts', 'key ts {broken', 'key ts "string"', 'key ts null'])(
    'a bad line is null: %j',
    (line) => {
      expect(parseCdxLine(line)).toBeNull()
    },
  )
})

describe('SURT keys', () => {
  test.each([
    ['www.datsan247.com', 'com,datsan247'],
    ['WWW2.Example.VN.', 'vn,example'],
    ['a.b.example.vn', 'vn,example,b,a'],
    ['example.vn', 'vn,example'],
  ])('%s -> %s', (host, key) => {
    expect(surtHost(host)).toBe(key)
  })

  test('urlkeyInHost: the host itself and its subdomains, not lookalikes', () => {
    expect(urlkeyInHost('com,datsan247)/a', 'com,datsan247')).toBe(true)
    expect(urlkeyInHost('com,datsan247,m)/a', 'com,datsan247')).toBe(true)
    expect(urlkeyInHost('com,datsan2470)/a', 'com,datsan247')).toBe(false)
    expect(urlkeyInHost('com,datsan)/a', 'com,datsan247')).toBe(false)
  })

  const label = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,10}[a-z0-9]$/)
  const hostArb = fc
    .array(label, { minLength: 2, maxLength: 4 })
    .filter((ls) => !/^www\d*$/.test(ls[0]!))
    .map((ls) => ls.join('.'))

  test('property: a page of a host and of its subdomains lies in the host key', () => {
    fc.assert(
      fc.property(hostArb, label, fc.webPath(), (host, sub, path) => {
        const key = surtHost(host)
        expect(urlkeyInHost(`${key})${path}`, key)).toBe(true)
        expect(urlkeyInHost(`${surtHost(`${sub}.${host}`)})${path}`, key)).toBe(true)
        // Another registrable name that merely starts the same never matches.
        expect(urlkeyInHost(`${key}x)${path}`, key)).toBe(false)
      }),
    )
  })

  test('property: surtHost reverses the labels and ignores case and www', () => {
    fc.assert(
      fc.property(hostArb, (host) => {
        expect(surtHost(`www.${host.toUpperCase()}`)).toBe(host.split('.').reverse().join(','))
      }),
    )
  })
})

describe('URL slugs and the URL filter', () => {
  test('decoded, folded, dash-wrapped', () => {
    // "san-bong-da" written with Vietnamese marks, percent-encoded.
    const marked = `s${String.fromCodePoint(0xe2)}n-b${String.fromCodePoint(0xf3)}ng-${String.fromCodePoint(0x111)}${String.fromCodePoint(0xe1)}`
    expect(urlSlug(`https://x.vn/${encodeURIComponent(marked)}?a=1`)).toBe('-x-vn-san-bong-da-a-1-')
    expect(urlSlug('http://X.vn/%E0%A4%A')).toBe('-x-vn-e0-a4-a-')
    expect(urlSlug('')).toBe('--')
  })

  test('property: slugs have one shape and are idempotent', () => {
    fc.assert(
      fc.property(fc.oneof(fc.webUrl(), fc.string()), (u) => {
        const s = urlSlug(u)
        expect(s).toMatch(/^-([a-z0-9]+(-[a-z0-9]+)*)?-$/)
        expect(urlSlug(s)).toBe(s)
      }),
    )
  })

  test.each([
    ['https://a.vn/san-bong-zeta', {}, 'keep'],
    ['https://a.vn/cho-thue-san-bong-zeta', {}, 'keep'],
    // "cho-thue-san" alone also rents stages, gondolas and flats (ADR 0048).
    ['https://a.vn/cho-thue-san-zeta', {}, 'no_keyword'],
    ['https://a.vn/cho-thue-san-khau-su-kien', {}, 'no_keyword'],
    ['https://a.vn/cho-thue-san-treo-gondola', {}, 'no_keyword'],
    ['https://a.vn/luu-tru/khach-san-bong-sen', {}, 'no_keyword'],
    ['https://a.vn/san-futsal', {}, 'keep'],
    // Single words that also mean something else once accents are gone are not enough.
    ['https://a.vn/futsal', {}, 'no_keyword'],
    ['https://a.vn/ke-tivi-dat-san', {}, 'no_keyword'],
    ['https://a.vn/dac-san-banh-chung', {}, 'no_keyword'],
    // Product, tag and contractor pages are not venue pages; exclusions are whole words.
    ['https://a.vn/san-pham/luoi-san-bong', {}, 'no_keyword'],
    ['https://a.vn/tag/san-bong', {}, 'no_keyword'],
    ['https://a.vn/san-bong-tagore', {}, 'keep'],
    ['https://a.vn/bao-gia-thi-cong-san-co-nhan-tao', {}, 'no_keyword'],
    // Pages Common Crawl kept on the golden set, none of them a venue's (ADR 0048):
    // projects, news sections, turf products, construction and lighting.
    ['https://a.vn/du-an-xay-dung-san-bong-da-mini/ban-giao-6-san-bong.html', {}, 'no_keyword'],
    ['https://a.vn/tin-tuc/tieu-chuan-anh-sang-cho-san-bong', {}, 'no_keyword'],
    ['https://a.vn/hau-truong/san-bong-doc-nhat', {}, 'no_keyword'],
    ['https://a.vn/tham-san-futsal', {}, 'no_keyword'],
    ['https://a.vn/vi/san_co_nhan_tao_turf-predator-laces', {}, 'no_keyword'],
    ['https://a.vn/hoan-thien-san-bong-tai-ninh-binh.html', {}, 'no_keyword'],
    ['https://a.vn/tai-sao-bong-da-duoc-ua-chuong-tren-san-co-nhan-tao', {}, 'no_keyword'],
    // A long number in the last segment: an article or a classified ad.
    ['https://a.vn/doi-mood-len-san-bong-20250830154323807.chn', {}, 'article'],
    ['https://a.vn/the-thao/pha-san-bong-c101a563011.html', {}, 'article'],
    ['https://a.vn/san-bong-da-mini-binh-thanh-414303/', {}, 'article'],
    ['https://a.vn/2025/san-bong-moi', {}, 'keep'],
    ['https://a.vn/san-bong-7-nguoi-so-2', {}, 'keep'],
    // News and product hosts.
    ['https://bongda24h.vn/san-bong-moi', {}, 'excluded_host'],
    ['https://phui.bongdaplus.vn/san-futsal', {}, 'excluded_host'],
    ['https://www.24h.com.vn/san-bong-moi', {}, 'excluded_host'],
    ['https://conhantaosaigon.com.vn/san-bong-a', {}, 'excluded_host'],
    ['https://www.adidas.com.vn/san-bong-a', {}, 'excluded_host'],
    ['https://sanbongdamini.vn/san-bong-a', {}, 'keep'],
    // Newspapers and video subdomains.
    ['https://baohatinh.vn/san-bong-moi', {}, 'excluded_host'],
    ['https://dantoc.baotintuc.vn/san-bong-moi', {}, 'excluded_host'],
    ['https://video.example.vn/san-bong-moi', {}, 'excluded_host'],
    ['https://a.vn/about', {}, 'no_keyword'],
    ['https://a.vn/san-bong-ro', { url: 'https://a.vn/san-bong-tennis' }, 'no_keyword'],
    ['https://a.vn/san-bong', { status: '301' }, 'not_ok'],
    ['https://a.vn/san-bong', { mime: 'application/pdf' }, 'not_html'],
    ['https://a.vn/san-bong', { url: 'not a url' }, 'not_ok'],
    // A keyword in the host counts for the home page only.
    ['https://datsan247.com/bai-viet/chinh-sach', {}, 'no_keyword'],
    ['https://datsan247.com/', {}, 'no_keyword'],
    ['https://datsan247.com/?page=2', {}, 'no_keyword'],
    ['https://sanbongminhduc.vn', {}, 'keep'],
  ] as const)('%s -> %s', (url, over, verdict) => {
    expect(judgeRecord(rec(url, over))).toBe(verdict)
  })

  test('excluded hosts and their subdomains, www ignored', () => {
    const f = { ...DEFAULT_URL_FILTER, excludeHosts: ['www.sanbong.vn'] }
    expect(judgeRecord(rec('https://sanbong.vn/san-bong-a'), f)).toBe('excluded_host')
    expect(judgeRecord(rec('https://m.sanbong.vn/san-bong-a'), f)).toBe('excluded_host')
    expect(judgeRecord(rec('https://notsanbong.vn/san-bong-a'), f)).toBe('keep')
  })
})

describe('area placement', () => {
  test('area slugs: names, English name, legacy provinces, aliases, joined forms', () => {
    const s = areaSlugs(hanoi)
    expect(s).toEqual(expect.arrayContaining(['ha-noi', 'hanoi', 'hn', 'ha-tay', 'hatay']))
    // Very short slugs never name an area.
    const tiny = Area.parse({
      id: 'tiny',
      name: 'X',
      bbox: { south: 1, west: 1, north: 2, east: 2 },
    })
    expect(areaSlugs(tiny, {})).toEqual([])
  })

  test('long names are not joined (no accidental tokens)', () => {
    const a = Area.parse({
      id: 'long-one',
      name: 'Alpha Beta Gamma Delta',
      bbox: { south: 1, west: 1, north: 2, east: 2 },
    })
    expect(areaSlugs(a, {})).toEqual(['alpha-beta-gamma-delta'])
  })

  test('placesOf matches whole tokens only', () => {
    const m = new Map([
      ['ha-noi', ['ha-noi', 'hanoi']],
      ['hcm', ['hcm']],
    ])
    expect(placesOf('https://a.vn/san-bong-hanoi', m)).toEqual(['ha-noi'])
    expect(placesOf('https://a.vn/san-bong-hanoix', m)).toEqual([])
    expect(placesOf('https://hcm.a.vn/ha-noi', m)).toEqual(['ha-noi', 'hcm'])
  })
})

describe('selectForArea', () => {
  const opts = { perHost: 10, max: 100 }

  test('own area first, then unplaced; other areas dropped; newest capture per URL', () => {
    const records = [
      rec('https://b.vn/san-bong-zeta', { timestamp: '20260101000000' }),
      rec('https://www.b.vn/san-bong-zeta/', { timestamp: '20261101000000' }),
      rec('https://a.vn/san-bong-hanoi-omega'),
      rec('https://a.vn/san-bong-saigon-omega'),
      rec('https://a.vn/x', { url: 'not a url' }),
    ]
    const r = selectForArea(records, hanoi, areas, opts)
    expect(r.selected.map((x) => x.url)).toEqual([
      'https://a.vn/san-bong-hanoi-omega',
      'https://www.b.vn/san-bong-zeta/',
    ])
    expect(r).toMatchObject({ otherArea: 1, overHostCap: 0, overRunCap: 0 })
    const s = selectForArea(records, hcmc, areas, opts)
    expect(s.selected.map((x) => x.url)).toEqual([
      'https://a.vn/san-bong-saigon-omega',
      'https://www.b.vn/san-bong-zeta/',
    ])
  })

  test('district areas: URLs naming only the parent city are taken after their own', () => {
    expect(district7.province).toBe('ho-chi-minh-city')
    const r = selectForArea(
      [rec('https://a.vn/san-bong-saigon-omega'), rec('https://a.vn/san-bong-hanoi-x')],
      district7,
      areas,
      opts,
    )
    expect(r.selected.map((x) => x.url)).toEqual(['https://a.vn/san-bong-saigon-omega'])
    expect(r.otherArea).toBe(1)
  })

  test('host and run caps', () => {
    const records = [
      ...['p', 'q', 'r'].map((x) => rec(`https://a.vn/san-bong-${x}`)),
      ...['p', 'q'].map((x) => rec(`https://b.vn/san-bong-${x}`)),
    ]
    const r = selectForArea(records, hanoi, areas, { perHost: 2, max: 3 })
    expect(r.selected).toHaveLength(3)
    expect(r.overHostCap).toBe(1)
    expect(r.overRunCap).toBe(1)
  })

  test('property: caps hold and each canonical URL appears once, as its newest capture', () => {
    const host = fc.constantFrom('a.vn', 'b.vn', 'www.b.vn', 'c.com.vn')
    const path = fc.constantFrom('san-bong-p', 'san-bong-q', 'futsal-r', 'san-bong-hanoi-s')
    const ts = fc.integer({ min: 20200101, max: 20261231 }).map((n) => `${n}000000`)
    const recordArb = fc
      .tuple(host, path, ts)
      .map(([h, p, t]) => rec(`https://${h}/${p}`, { timestamp: t }))
    fc.assert(
      fc.property(
        fc.array(recordArb, { maxLength: 40 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 12 }),
        (records, perHost, max) => {
          const r = selectForArea(records, hanoi, areas, { perHost, max })
          expect(r.selected.length).toBeLessThanOrEqual(max)
          const byHost = new Map<string, number>()
          for (const s of r.selected) {
            const h = new URL(s.url).hostname.replace(/^www\./, '')
            byHost.set(h, (byHost.get(h) ?? 0) + 1)
          }
          for (const n of byHost.values()) expect(n).toBeLessThanOrEqual(perHost)
          const canon = r.selected.map((s) => canonicalUrl(s.url))
          expect(new Set(canon).size).toBe(canon.length)
          for (const s of r.selected) {
            const newest = Math.max(
              ...records
                .filter((x) => canonicalUrl(x.url) === canonicalUrl(s.url))
                .map((x) => Number(x.timestamp)),
            )
            expect(Number(s.timestamp)).toBe(newest)
          }
          const distinct = new Set(records.map((x) => canonicalUrl(x.url))).size
          expect(r.selected.length + r.otherArea + r.overHostCap + r.overRunCap).toBe(distinct)
        },
      ),
    )
  })
})
