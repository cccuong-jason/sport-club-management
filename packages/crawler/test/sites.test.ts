import { describe, expect, test } from 'vitest'
import { findArea, loadAreas, type Area } from '../src/area'
import { CrawlError } from '../src/errors'
import { SourceDefinition } from '../src/registry'
import {
  articleLinks,
  cityOptions,
  hasNextPage,
  listingCards,
  matchesLocality,
  matchesProvince,
  placeKey,
  provinceNames,
  SITE_PARSERS,
} from '../src/sites'
import { asInt, asString } from '../src/sites/common'
import { directoryAdapter } from '../src/sources/directory'
import type { DiscoverContext, FetchRef, StoredDocument } from '../src/sources/types'
import { fakeFetch, fixture, html, now, stored, testHttp } from './helpers'

const areas = loadAreas()
const hcm = findArea(areas, 'ho-chi-minh-city')!
const d7 = findArea(areas, 'hcmc-district-7')!
const hanoi = findArea(areas, 'ha-noi')!
const site = (id: string) => fixture(`sites/${id}.html`)

const def = (id: 'thegioithethao' | 'toplist' | 'datsan247', over: Record<string, unknown> = {}) =>
  SourceDefinition.parse({
    id,
    adapter: 'directory',
    candidateSource: 'directory_site',
    baseUrl: {
      thegioithethao: 'https://thegioithethao.vn',
      toplist: 'https://toplist.vn',
      datsan247: 'https://datsan247.com',
    }[id],
    rateLimitMs: 3000,
    settings: { parser: id },
    ...over,
  })
const adapter = (id: Parameters<typeof def>[0], over: Record<string, unknown> = {}) =>
  directoryAdapter(def(id, over), { respectRobots: true, robotsAgent: 'test-crawler' })

/** A response whose final URL differs from the requested one (a followed redirect). */
function redirected(body: string, url: string) {
  const res = html(body)
  Object.defineProperty(res, 'url', { value: url })
  return res
}

function ctx(fetch: ReturnType<typeof fakeFetch>, area: Area, cursor: unknown = null) {
  const checkpoints: { cursor: unknown; found: FetchRef[] }[] = []
  const c: DiscoverContext = {
    http: testHttp(fetch),
    area,
    province: area.province ? findArea(areas, area.province) : null,
    cell: null,
    unit: null,
    keywords: [],
    now,
    cursor,
    checkpoint: async (cursor, found) => {
      checkpoints.push({ cursor, found })
    },
  }
  return { ctx: c, checkpoints }
}

const page = (url: string, body: string): StoredDocument =>
  stored({
    source: 'directory_site',
    sourceRef: url,
    url,
    kind: 'html',
    contentType: 'text/html',
    bytes: new TextEncoder().encode(body),
    httpStatus: 200,
    fetchedAt: '2026-12-05T02:00:00.000Z',
    publishedAt: null,
  })

const fields = (c: { observations: { field: string; value: unknown }[] }) =>
  c.observations.reduce<Record<string, unknown[]>>(
    (acc, o) => ((acc[o.field] ??= []).push(o.value), acc),
    {},
  )

describe('place matching', () => {
  test('placeKey drops unit words but keeps numbered districts', () => {
    expect(placeKey('Th\u00e0nh ph\u1ed1 H\u1ed3 Ch\u00ed Minh')).toBe('ho chi minh')
    expect(placeKey('Qu\u1eadn 7')).toBe('quan 7')
    expect(placeKey('Q. 7')).toBe('quan 7')
    expect(placeKey('Huy\u1ec7n Nh\u00e0 B\u00e8')).toBe('nha be')
  })

  test('province names include former provinces; district areas use their province', () => {
    expect(provinceNames(d7, hcm)).toEqual(provinceNames(hcm, null))
    expect(provinceNames(d7, null)).toEqual([])
    expect(matchesProvince('B\u00ecnh D\u01b0\u01a1ng', hcm, null)).toBe(true)
    expect(matchesProvince('Ho Chi Minh City', d7, hcm)).toBe(true)
    expect(matchesProvince('H\u00e0 N\u1ed9i', hcm, null)).toBe(false)
  })

  test('localities filter only district areas', () => {
    expect(matchesLocality('Qu\u1eadn 7', d7)).toBe(true)
    expect(matchesLocality('Qu\u1eadn 12', d7)).toBe(false)
    expect(matchesLocality(null, d7)).toBe(false)
    expect(matchesLocality(null, hcm)).toBe(true)
  })

  test('settings readers fall back on bad values', () => {
    expect(asInt(3, 1)).toBe(3)
    expect(asInt('3', 1)).toBe(1)
    expect(asInt(-2, 1)).toBe(1)
    expect(asInt(1.5, 1)).toBe(1)
    expect(asString('x', 'y')).toBe('x')
    expect(asString('', 'y')).toBe('y')
    expect(asString(4, 'y')).toBe('y')
  })
})

describe('thegioithethao', () => {
  const parser = SITE_PARSERS.thegioithethao!
  const listing = site('tgtt-listing-hcm')
  const lastPage = listing.replace(/<ul class="pagination[\s\S]*?<\/ul>/, '')
  const empty = '<html><body><form><select name="city_id"></select></form></body></html>'

  test('reads the province filter and the venue cards', () => {
    const cities = cityOptions(listing)
    expect(cities.length).toBeGreaterThan(60)
    expect(cities.find((c) => c.id === '79')!.label).toBe('H\u1ed3 Ch\u00ed Minh')
    const cards = listingCards(
      listing,
      'https://thegioithethao.vn/san-the-thao-plf-c79?id_categories=1',
    )
    expect(cards.length).toBeGreaterThan(3)
    for (const c of cards) {
      expect(c.url).toMatch(/^https:\/\/thegioithethao\.vn\/[a-z0-9-]+-f-[A-Za-z0-9]{5}$/)
      expect(c.province).toBe('H\u1ed3 Ch\u00ed Minh')
    }
    // Featured cards of every sport of ours stay; the venue page decides.
    expect(cards.some((c) => /cau-long/.test(c.url))).toBe(true)
    expect(cards.some((c) => /pickleball/.test(c.url))).toBe(true)
    expect(cityOptions('<html></html>')).toEqual([])
  })

  test('paging: a next link means another page', () => {
    expect(hasNextPage(listing, 1)).toBe(true)
    expect(hasNextPage(listing, 9)).toBe(false)
    expect(hasNextPage(lastPage, 1)).toBe(false)
  })

  test('discovery walks every matching province and page, checkpointing each page', async () => {
    const f = fakeFetch((url) => {
      if (url.endsWith('/robots.txt'))
        return new Response('User-agent: *\nDisallow: /admin', { status: 200 })
      const u = new URL(url)
      const city = u.searchParams.get('city_id')
      const p = Number(u.searchParams.get('page') ?? 1)
      if (u.pathname === '/san-the-thao' && !city) return html(listing)
      if (city === '79')
        return redirected(listing, `https://thegioithethao.vn/san-the-thao-plf-c79?id_categories=1`)
      if (u.pathname === '/san-the-thao-plf-c79') return html(p >= 2 ? lastPage : listing)
      return html(empty)
    })
    const { ctx: c, checkpoints } = ctx(f, hcm)
    const res = await parser.discover(c, siteContext(f))
    const pages = f.calls.map((x) => x.url).filter((u) => !u.endsWith('robots.txt'))
    expect(pages[0]).toBe('https://thegioithethao.vn/san-the-thao?id_categories=1')
    // HCM and its two former provinces; HCM has two pages, on the site's own URL after the redirect.
    expect(pages).toContain('https://thegioithethao.vn/san-the-thao-plf-c79?id_categories=1&page=2')
    expect(pages.filter((u) => u.includes('city_id='))).toHaveLength(3)
    // The site lists the former provinces before HCM: HCM is the third option.
    expect(checkpoints.map((x) => x.cursor)).toEqual([
      { category: 0, city: 1, page: 1 },
      { category: 0, city: 2, page: 1 },
      { category: 0, city: 2, page: 2 },
      { category: 0, city: 3, page: 1 },
    ])
    expect(new Set(checkpoints.flatMap((x) => x.found.map((r) => r.url)))).toEqual(
      new Set(res.refs.map((r) => r.url)),
    )
    expect(res.refs.length).toBeGreaterThan(0)
    expect(res.refs.every((r) => r.source === 'thegioithethao')).toBe(true)
    expect(res.skipped).toEqual([])
  })

  test('a district area keeps only its own cards and resumes from the cursor', async () => {
    const f = fakeFetch((url) => {
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
      const u = new URL(url)
      if (u.pathname === '/san-the-thao' && !u.searchParams.get('city_id')) return html(listing)
      return html(lastPage)
    })
    const { ctx: c } = ctx(f, d7, { city: 2, page: 2 })
    const res = await parser.discover(c, siteContext(f))
    // Resumed on HCM's second page: the former provinces and page 1 are not requested again.
    const urls = f.calls.map((x) => x.url)
    expect(urls).toEqual([
      'https://thegioithethao.vn/san-the-thao?id_categories=1',
      'https://thegioithethao.vn/san-the-thao?id_categories=1&city_id=79&page=2',
    ])
    expect(res.skipped!.every((s) => s === 'outside_area')).toBe(true)
    expect(res.skipped!.length + res.refs.length).toBeGreaterThan(0)
  })

  test.each([
    ['tgtt-detail-hanoi', 'https://thegioithethao.vn/san-bong-da-the-one-gamuda-f-SDRW8', 'ha-noi'],
    [
      'tgtt-detail-binh-duong',
      'https://thegioithethao.vn/san-bong-hoang-long-d7-f-JmhZH',
      'ho-chi-minh-city',
    ],
  ])('a detail page (%s) becomes one candidate without the site hotline', (file, url) => {
    const out = parser.map(page(url, site(file)), siteContext(fakeFetch(() => html(''))))!
    expect(out.skipped).toEqual([])
    expect(out.candidates).toHaveLength(1)
    const c = out.candidates[0]!
    expect(c.source).toBe('directory_site')
    expect(c.sourceRef).toBe(url)
    const f = fields(c)
    expect(f.name).toHaveLength(1)
    expect(f.address).toHaveLength(1)
    expect(f.phone).toBeUndefined()
    expect(f.pitch_types![0]).toEqual(expect.arrayContaining([expect.stringMatching(/^(5|7|11)$/)]))
    expect(f.pitch_count![0]).toBeGreaterThan(0)
    expect(f.opening_hours).toHaveLength(1)
    expect(f.parking).toEqual([true])
    expect(f.price).toBeUndefined() // "contact us"
    expect(f.photo).toBeUndefined() // venue facts only (ADR 0089)
    expect(c.observations.every((o) => o.extractor === 'site-thegioithethao-v1')).toBe(true)
  })

  test('pages it does not read, non-football venues and pages without a title', () => {
    const s = siteContext(fakeFetch(() => html('')))
    expect(
      parser.map(page('https://thegioithethao.vn/san-the-thao?id_categories=1', listing), s),
    ).toBeNull()
    const as = (court: string) =>
      site('tgtt-detail-hanoi').replace(/B&#243;ng &#273;&#225;/g, court)
    const at = 'https://thegioithethao.vn/x-f-ABCDE'
    const tennis = fields(parser.map(page(at, as('Tennis')), s)!.candidates[0]!)
    expect(tennis.sport![0]).toEqual({ sport: 'tennis', attr: 'offered', value: true })
    expect(tennis.pitch_types).toBeUndefined()
    expect(tennis.pitch_count).toBeUndefined()
    expect(parser.map(page(at, as('Yoga')), s)!.skipped).toEqual(['no_supported_sport'])
    expect(
      parser.map(page('https://thegioithethao.vn/x-f-ABCDE', '<html></html>'), s)!.skipped,
    ).toEqual(['not_a_venue_page'])
    const priced = site('tgtt-detail-hanoi').replace(
      /(Gi&#225; s&#226;n:\s*<\/span>\s*<span[^>]*>)\s*Li&#234;n h&#7879;/,
      '$1 S&#226;n 7: 500k/h',
    )
    const out = parser.map(page('https://thegioithethao.vn/x-f-ABCDE', priced), s)!
    expect(fields(out.candidates[0]!).price).toEqual([
      {
        pitchType: '7',
        dayType: 'any',
        from: '00:00',
        to: '24:00',
        amountVnd: 500000,
        unit: 'hour',
      },
    ])
  })
})

describe('toplist', () => {
  const parser = SITE_PARSERS.toplist!
  const tag = site('toplist-tag')
  const article = site('toplist-article-hcm')
  const url =
    'https://toplist.vn/top-list/dia-chi-san-bong-nhan-tao-chat-luong-nhat-tai-tphcm-46430.htm'

  test('article links: only list articles, de-duplicated', () => {
    const links = articleLinks(tag, 'https://toplist.vn/')
    expect(links.length).toBeGreaterThan(20)
    expect(
      links.every((l) => /^https:\/\/toplist\.vn\/top-list\/[a-z0-9-]+-\d+\.htm$/.test(l.url)),
    ).toBe(true)
    expect(links.some((l) => l.url.includes('khong-phai-bai-viet'))).toBe(false)
  })

  test('discovery keeps pitch lists for the area province (aliases and former provinces)', async () => {
    const f = fakeFetch((u) =>
      u.endsWith('/robots.txt') ? new Response('', { status: 200 }) : html(tag),
    )
    const { ctx: c, checkpoints } = ctx(f, hcm)
    const res = await parser.discover(c, siteContext(f, 'toplist', { tagPath: '/top-lists/x/' }))
    expect(res.refs.map((r) => r.url)).toEqual(
      expect.arrayContaining([
        url,
        'https://toplist.vn/top-list/san-bong-nhan-tao-chat-luong-nhat-vung-tau-53348.htm',
      ]),
    )
    // Shoe shops do not match the pitch pattern; other provinces are outside the area.
    expect(res.refs.some((r) => r.url!.includes('giay'))).toBe(false)
    expect(res.skipped!.filter((s) => s === 'outside_area').length).toBeGreaterThan(5)
    expect(checkpoints).toEqual([{ cursor: null, found: res.refs }])

    const dn = await parser.discover(
      ctx(f, findArea(areas, 'da-nang')!).ctx,
      siteContext(f, 'toplist'),
    )
    // Quang Nam merged into Da Nang in 2025.
    expect(dn.refs.map((r) => r.url).sort()).toEqual([
      'https://toplist.vn/top-list/san-bong-nhan-tao-chat-luong-nhat-quang-nam-62351.htm',
      'https://toplist.vn/top-list/san-bong-nhan-tao-chat-luong-nhat-tai-da-nang-46428.htm',
    ])
  })

  test('an article becomes one candidate per list item', () => {
    const out = parser.map(
      page(url, article),
      siteContext(
        fakeFetch(() => html('')),
        'toplist',
      ),
    )!
    expect(out.skipped).toEqual([])
    expect(out.candidates).toHaveLength(4)
    for (const c of out.candidates) {
      expect(c.sourceRef).toMatch(new RegExp(`^${url.replace(/\./g, '\\.')}#item-\\d+$`))
      const f = fields(c)
      expect(f.name).toHaveLength(1)
      expect(f.address).toHaveLength(1)
      expect(f.phone!.every((p) => /^\+84\d{9,10}$/.test(String(p)))).toBe(true)
      expect(f.photo![0]).toMatch(/^https:\/\/toplist\.vn\/images\//)
    }
    expect(new Set(out.candidates.map((c) => c.sourceRef)).size).toBe(4)
  })

  test('other pages and items without a name', () => {
    const s = siteContext(
      fakeFetch(() => html('')),
      'toplist',
    )
    expect(parser.map(page('https://toplist.vn/top-lists/x/', tag), s)).toBeNull()
    expect(parser.map(page(url, '<html><body>nothing</body></html>'), s)!.skipped).toEqual([
      'not_a_venue_page',
    ])
    const unnamed = '<ul><li id="li-data-1"><h3 class="media-heading"></h3>x</li></ul>'
    expect(parser.map(page(url, unnamed), s)!.skipped).toEqual(['unnamed'])
    const priced =
      '<ul><li id="li-data-2"><h3 class="media-heading">San A</h3><p>Gia: San 5: 300k/h</p><p>Gio mo cua: 6h - 22h</p></li></ul>'
    const f = fields(parser.map(page(url, priced), s)!.candidates[0]!)
    expect(f.price).toEqual([
      {
        pitchType: '5',
        dayType: 'any',
        from: '00:00',
        to: '24:00',
        amountVnd: 300000,
        unit: 'hour',
      },
    ])
    expect(f.opening_hours).toHaveLength(1)
  })
})

describe('datsan247', () => {
  const parser = SITE_PARSERS.datsan247!
  const listing = site('datsan247-listing')
  const url = 'https://datsan247.com/danh-sach-san-bai/1'

  test('discovery hands over the listing itself', async () => {
    const f = fakeFetch(() => html(''))
    const { ctx: c, checkpoints } = ctx(f, hanoi)
    const res = await parser.discover(c, siteContext(f, 'datsan247', { categoryId: 1 }))
    expect(res.refs).toEqual([{ source: 'datsan247', ref: url, url }])
    expect(checkpoints).toHaveLength(1)
    expect(f.calls).toHaveLength(0)
  })

  test('sanitize removes every script (account data)', () => {
    expect(parser.sanitize!(listing)).not.toMatch(/__NUXT__|owner@example/)
  })

  test('the cards become candidates; demo records are skipped', () => {
    const out = parser.map(
      page(url, parser.sanitize!(listing)),
      siteContext(
        fakeFetch(() => html('')),
        'datsan247',
      ),
    )!
    expect(out.candidates.length).toBeGreaterThanOrEqual(6)
    expect(out.skipped.filter((s) => s === 'demo_record').length).toBeGreaterThanOrEqual(1)
    for (const c of out.candidates) {
      expect(c.sourceRef).toMatch(/^https:\/\/datsan247\.com\//)
      expect(fields(c).name).toHaveLength(1)
    }
    expect(out.candidates.filter((c) => fields(c).phone).length).toBeGreaterThan(3)
    expect(
      parser.map(
        page('https://datsan247.com/chi-tiet/1', listing),
        siteContext(
          fakeFetch(() => html('')),
          'datsan247',
        ),
      ),
    ).toBeNull()
    expect(
      parser.map(
        page(url, '<html></html>'),
        siteContext(
          fakeFetch(() => html('')),
          'datsan247',
        ),
      )!.skipped,
    ).toEqual(['not_a_venue_page'])
  })
})

describe('parser edge cases', () => {
  const s = (id: 'toplist' | 'datsan247') =>
    siteContext(
      fakeFetch(() => html('')),
      id,
    )
  const noUrl = (ref: string, body: string): StoredDocument => ({
    ...page(ref, body),
    meta: { ...page(ref, body).meta, url: null },
  })
  const longName = 'x'.repeat(400)

  test('toplist: a district area without a province matches no article', async () => {
    const f = fakeFetch((u) =>
      u.endsWith('/robots.txt') ? new Response('', { status: 200 }) : html(site('toplist-tag')),
    )
    const loose = { ...d7, province: null }
    const res = await SITE_PARSERS.toplist!.discover(ctx(f, loose).ctx, siteContext(f, 'toplist'))
    expect(res.refs).toEqual([])
    expect(res.skipped!.every((r) => r === 'outside_area')).toBe(true)
  })

  test('toplist: a stored page without a URL uses its ref; an item too long to keep', () => {
    const ref = 'https://toplist.vn/top-list/san-bong-a-1.htm'
    const item = (name: string) =>
      `<ul><li id="li-data-7"><h3 class="media-heading">${name}</h3></li></ul>`
    const ok = SITE_PARSERS.toplist!.map(noUrl(ref, item('San A')), s('toplist'))!
    expect(ok.candidates[0]!.sourceRef).toBe(`${ref}#item-7`)
    const bad = SITE_PARSERS.toplist!.map(noUrl(ref, item(longName)), s('toplist'))!
    expect(bad.candidates).toEqual([])
    expect(bad.skipped).toEqual(['invalid_observation', 'invalid_candidate'])
  })

  test('datsan247: cards without a title link are ignored; an invalid name is reported', () => {
    const ref = 'https://datsan247.com/danh-sach-san-bai/1'
    const card = (title: string) =>
      `<div class="listing-item">${title}<div class="map-item">0900100001</div>` +
      '<div class="geodir-category-location"><div class="row">0900100001</div>' +
      '<div class="row">12 Nguyen Van Linh, Q.7, HCM</div></div></div>'
    const noTitle = SITE_PARSERS.datsan247!.map(
      noUrl(ref, card('<h3>no link</h3>')),
      s('datsan247'),
    )!
    expect(noTitle).toEqual({ candidates: [], followUps: [], skipped: ['not_a_venue_page'] })
    const titled = (name: string) =>
      card(`<h3 class="title-sin_map"><a href="/chi-tiet/9">${name}</a></h3>`)
    const ok = SITE_PARSERS.datsan247!.map(noUrl(ref, titled('San B')), s('datsan247'))!
    expect(ok.candidates[0]!.sourceRef).toBe('https://datsan247.com/chi-tiet/9')
    const bad = SITE_PARSERS.datsan247!.map(noUrl(ref, titled(longName)), s('datsan247'))!
    expect(bad.skipped).toEqual(['invalid_observation', 'invalid_candidate'])
  })
})

describe('directory adapter', () => {
  test('availability: parser missing, disabled, enabled', () => {
    expect(adapter('toplist').availability()).toEqual({ enabled: true })
    expect(adapter('toplist', { enabled: false }).availability()).toEqual({
      enabled: false,
      code: 'source_disabled',
    })
    expect(adapter('toplist', { settings: { parser: 'nope' } }).availability()).toEqual({
      enabled: false,
      code: 'parser_not_found',
    })
    expect(adapter('toplist').id).toBe('toplist')
    expect(adapter('toplist').kind).toBe('directory_site')
  })

  test('without a parser discovery and map refuse', async () => {
    const a = adapter('toplist', { settings: { parser: 'nope' } })
    const f = fakeFetch(() => html(''))
    await expect(a.discover(ctx(f, hcm).ctx)).rejects.toMatchObject({ code: 'parser_not_found' })
    expect(a.map(page('https://toplist.vn/top-list/a-1.htm', ''))).toBeNull()
  })

  test('robots.txt is respected for listing pages and fetches', async () => {
    const f = fakeFetch((u) =>
      u.endsWith('/robots.txt')
        ? new Response('User-agent: *\nDisallow: /', { status: 200 })
        : html(site('toplist-tag')),
    )
    const err = await adapter('toplist')
      .discover(ctx(f, hcm).ctx)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CrawlError)
    expect((err as CrawlError).code).toBe('robots_disallowed')
    const fetchErr = await adapter('toplist')
      .fetch(
        { source: 'toplist', ref: 'https://toplist.vn/top-list/a-1.htm' },
        { http: testHttp(f), now },
      )
      .catch((e: unknown) => e)
    expect((fetchErr as CrawlError).code).toBe('robots_disallowed')
  })

  test('fetch sends validators, maps 304 to not_modified and sanitizes before storage', async () => {
    const f = fakeFetch((u, init) => {
      if (u.endsWith('/robots.txt')) return new Response('', { status: 404 })
      const h = new Headers(init?.headers)
      if (h.get('if-none-match') === '"v1"') return new Response(null, { status: 304 })
      return new Response(site('datsan247-listing'), {
        headers: {
          'content-type': 'text/html',
          etag: '"v2"',
          'last-modified': 'Sat, 05 Dec 2026 00:00:00 GMT',
        },
      })
    })
    const a = adapter('datsan247')
    const ref = {
      source: 'datsan247',
      ref: 'https://datsan247.com/danh-sach-san-bai/1',
      url: 'https://datsan247.com/danh-sach-san-bai/1',
    }
    const doc = await a.fetch(ref, { http: testHttp(f), now })
    expect(new TextDecoder().decode(doc.bytes)).not.toMatch(/__NUXT__|owner@example/)
    expect(doc.validators).toEqual({ etag: '"v2"', lastModified: 'Sat, 05 Dec 2026 00:00:00 GMT' })
    expect(doc.source).toBe('directory_site')
    const err = await a
      .fetch(ref, { http: testHttp(f), now, conditional: { etag: '"v1"', lastModified: null } })
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('not_modified')
    const mapped = a.map(stored(doc))!
    expect(mapped.candidates.length).toBeGreaterThan(0)
  })

  test('a listing page that is not HTML is refused', async () => {
    const f = fakeFetch((u) =>
      u.endsWith('/robots.txt')
        ? new Response('', { status: 404 })
        : new Response('{}', { headers: { 'content-type': 'application/json' } }),
    )
    await expect(adapter('toplist').discover(ctx(f, hcm).ctx)).rejects.toMatchObject({
      code: 'unsupported_content_type',
    })
  })
})

/** The parser's site context as the directory adapter builds it (robots off for brevity). */
function siteContext(
  f: ReturnType<typeof fakeFetch>,
  id: Parameters<typeof def>[0] = 'thegioithethao',
  settings: Record<string, unknown> = {},
) {
  const d = def(id, { settings: { parser: id, ...settings } })
  return {
    sourceId: d.id,
    candidateSource: d.candidateSource,
    baseUrl: d.baseUrl!,
    settings: d.settings,
    async get(http: ReturnType<typeof testHttp>, url: string) {
      const res = await http(url)
      return { html: res.text(), url: res.url }
    },
  }
}

describe('parser edges', () => {
  const s = (id: Parameters<typeof def>[0]) =>
    siteContext(
      fakeFetch(() => html('')),
      id,
    )

  test('thegioithethao cards without a detail link or a district', () => {
    const cards = [
      '<div nh-playground="1" class="playground-item"><div class="playground-title"><a href="/tin-tuc/x">San bong A</a></div></div>',
      '<div nh-playground="2" class="playground-item"><div class="playground-title">no link</div></div>',
      '<div nh-playground="3" class="playground-item"><div class="playground-title"><a href="/san-bong-b-f-ABCDE">San bong B</a></div><div class="address"><span>Khu vuc:</span>Ha Noi</div></div>',
    ].join('')
    expect(listingCards(cards, 'https://thegioithethao.vn/')).toEqual([
      {
        url: 'https://thegioithethao.vn/san-bong-b-f-ABCDE',
        name: 'San bong B',
        district: null,
        province: 'Ha Noi',
      },
    ])
  })

  test('a thegioithethao detail page with a football name but no pitch list or info block', () => {
    const bare = '<h1 class="playground-title-detail">San bong da C</h1>'
    const out = SITE_PARSERS.thegioithethao!.map(
      page('https://thegioithethao.vn/san-bong-da-c-f-ABCDE', bare),
      s('thegioithethao'),
    )!
    expect(out.candidates).toHaveLength(1)
    expect(out.candidates[0]!.observations.map((o) => o.field)).toEqual(['name'])
  })

  test('toplist: a district area uses its province; items with unusable phones keep the rest', async () => {
    const f = fakeFetch((u) =>
      u.endsWith('/robots.txt') ? new Response('', { status: 404 }) : html(site('toplist-tag')),
    )
    const res = await SITE_PARSERS.toplist!.discover(ctx(f, d7).ctx, siteContext(f, 'toplist'))
    expect(res.refs.map((r) => r.url)).toContain(
      'https://toplist.vn/top-list/dia-chi-san-bong-nhan-tao-chat-luong-nhat-tai-tphcm-46430.htm',
    )
    const tinh = findArea(areas, 'lao-cai')!
    const lc = await SITE_PARSERS.toplist!.discover(ctx(f, tinh).ctx, siteContext(f, 'toplist'))
    expect(lc.refs).toEqual([])
    const item =
      '<ul><li id="li-data-5"><h3 class="media-heading">San E</h3><a href="tel:12">x</a><p>Dien thoai: 0900100010</p></li></ul>'
    const out = SITE_PARSERS.toplist!.map(
      page('https://toplist.vn/top-list/a-1.htm', item),
      s('toplist'),
    )!
    expect(fields(out.candidates[0]!).phone).toEqual(['+84900100010'])
  })

  test('datsan247 cards without a link are skipped; cards without an address are not placeable', () => {
    const cards =
      '<div class="listing-item"><div class="title-sin_map">no link</div></div>' +
      '<div class="listing-item"><div class="title-sin_map"><a href="/chi-tiet/9">San F</a></div><div class="map-item">0900100011</div></div>'
    const out = SITE_PARSERS.datsan247!.map(
      page('https://datsan247.com/danh-sach-san-bai/1', cards),
      s('datsan247'),
    )!
    // The list covers the whole country: without an address no area run could claim it.
    expect(out.candidates).toEqual([])
    expect(out.skipped).toEqual(['no_address'])
  })

  test('a directory row whose parser setting is not a string has no parser', () => {
    expect(adapter('toplist', { settings: { parser: 5 } }).availability()).toEqual({
      enabled: false,
      code: 'parser_not_found',
    })
  })
})
