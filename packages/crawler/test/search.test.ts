import { describe, expect, test } from 'vitest'
import { findArea, loadAreas, localityUnits, type WorkUnit } from '../src/area'
import { CrawlError } from '../src/errors'
import { mapCoordinates, rulesExtractor } from '../src/extract/rules'
import { pageToCandidates } from '../src/extract/to-candidates'
import { htmlToText, pageTitle } from '../src/html'
import { SourceDefinition } from '../src/registry'
import {
  duckduckgoUrl,
  isDuckduckgoChallenge,
  parseDuckduckgo,
  parseSearxng,
  searxngUrl,
} from '../src/search/engines'
import { placeFor, SEARCH_TEMPLATES, searchQueries } from '../src/search/queries'
import { webSearchAdapter } from '../src/search/web-search'
import type { DiscoverContext, FetchRef } from '../src/sources/types'
import { fakeFetch, fixture, html, json, now, stored, testHttp } from './helpers'

const areas = loadAreas()
const hcm = findArea(areas, 'ho-chi-minh-city')!
const d7 = findArea(areas, 'hcmc-district-7')!
const HCM_NAME = 'Th\u00e0nh ph\u1ed1 H\u1ed3 Ch\u00ed Minh'
const Q7 = 'Qu\u1eadn 7'

describe('search queries', () => {
  test('templates are Vietnamese with diacritics and a {place}', () => {
    expect(SEARCH_TEMPLATES.length).toBeGreaterThanOrEqual(3)
    for (const t of SEARCH_TEMPLATES) {
      expect(t).toContain('{place}')
      expect(t).toMatch(/[\u00e0-\u1ef9]/)
    }
  })

  test('place: a district area is its locality plus the province; a province its own name', () => {
    const [unit] = localityUnits(d7)
    expect(unit).toMatchObject({ kind: 'locality', locality: Q7 })
    expect(placeFor(unit!, d7, hcm)).toBe(`${Q7} ${HCM_NAME}`)
    const units = localityUnits(hcm)
    expect(units[0]).toMatchObject({ locality: HCM_NAME })
    expect(placeFor(units[0]!, hcm, null)).toBe(HCM_NAME)
    expect(placeFor(units[1]!, hcm, null)).toBe(
      `${units[1]!.kind === 'locality' ? units[1]!.locality : ''} ${HCM_NAME}`,
    )
    expect(placeFor(null, d7, hcm)).toBe(HCM_NAME)
    expect(placeFor(null, d7, null)).toBe(d7.name)
    const grid: WorkUnit = {
      kind: 'grid',
      key: 'g1:0',
      cell: {
        key: 'g1:0',
        index: 0,
        bbox: { south: 0, west: 0, north: 1, east: 1 },
        center: { lat: 0.5, lng: 0.5 },
      },
    }
    expect(placeFor(grid, hcm, null)).toBe(HCM_NAME)
  })

  test('one query per template, de-duplicated and trimmed', () => {
    const qs = searchQueries(localityUnits(d7)[0]!, d7, hcm)
    expect(qs).toHaveLength(SEARCH_TEMPLATES.length)
    expect(qs.every((q) => q.includes(`${Q7} ${HCM_NAME}`))).toBe(true)
    expect(searchQueries(null, hcm, null, ['  a  {place} ', 'a {place}'])).toEqual([
      `a ${HCM_NAME}`,
    ])
  })
})

describe('engines', () => {
  test('SearXNG URL and results', () => {
    expect(searxngUrl('http://127.0.0.1:8888', 'san bong', 1)).toBe(
      'http://127.0.0.1:8888/search?q=san+bong&format=json&language=vi-VN&safesearch=0',
    )
    expect(searxngUrl('https://s.example/searx/', 'x', 2, 'en')).toBe(
      'https://s.example/searx/search?q=x&format=json&language=en&safesearch=0&pageno=2',
    )
    const results = parseSearxng(fixture('search/searxng-results.json'), 20)
    expect(results).toHaveLength(4)
    expect(results[0]).toMatchObject({ url: 'https://sanbongquan7.example.vn/', rank: 21 })
    expect(results.map((r) => r.rank)).toEqual([21, 22, 23, 24])
    expect(parseSearxng('{"results":[{"url":"https://a.vn/"}]}')[0]).toEqual({
      url: 'https://a.vn/',
      title: '',
      snippet: '',
      rank: 1,
    })
  })

  test.each([['not json'], ['{}'], ['{"results":"x"}']])('SearXNG refuses %s', (body) => {
    expect(() => parseSearxng(body)).toThrow(
      expect.objectContaining({ code: 'search_invalid_response' }),
    )
  })

  test('DuckDuckGo URL and results: ads skipped, redirect links unwrapped', () => {
    expect(duckduckgoUrl('https://html.duckduckgo.com/html/', 'san bong', 'vn-vi')).toBe(
      'https://html.duckduckgo.com/html/?q=san+bong&kl=vn-vi',
    )
    const results = parseDuckduckgo(fixture('search/ddg-results.html'))
    expect(results.map((r) => r.url)).toEqual([
      'https://sanbongquan7.example.vn/',
      'https://www.facebook.com/sanbonghoangkim',
      'https://thegioithethao.vn/san-bong-hoang-kim-f-AbCdE',
      'https://dulich.example.vn/quan-7',
      'https://toplist.vn/top-list/dia-chi-san-bong-nhan-tao-chat-luong-nhat-tai-tphcm-46430.htm',
    ])
    expect(results.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5])
    expect(results[0]!.title).toMatch(/^S\u00e2n b\u00f3ng/)
    expect(results[0]!.snippet).toContain('300k/h')
    const direct =
      '<div class="result"><a class="result__a" href="https://a.vn/x">A</a></div><div class="result"><a class="result__a" href="javascript:void(0)">B</a></div>'
    expect(parseDuckduckgo(direct).map((r) => r.url)).toEqual(['https://a.vn/x'])
  })

  test('a DuckDuckGo challenge is recognised and never answered', () => {
    const page = fixture('search/ddg-challenge.html')
    expect(isDuckduckgoChallenge(200, page)).toBe(true)
    expect(isDuckduckgoChallenge(202, '')).toBe(true)
    expect(isDuckduckgoChallenge(200, fixture('search/ddg-results.html'))).toBe(false)
    expect(() => parseDuckduckgo(page)).toThrow(
      expect.objectContaining({ code: 'search_challenged', retryable: false }),
    )
    expect(() => parseDuckduckgo('', 202)).toThrow(CrawlError)
  })
})

describe('web search adapter', () => {
  const def = (over: Record<string, unknown> = {}) =>
    SourceDefinition.parse({
      id: 'duckduckgo',
      adapter: 'web_search',
      candidateSource: 'web_page',
      baseUrl: 'https://html.duckduckgo.com/html/',
      rateLimitMs: 20000,
      granularity: 'locality',
      priority: 45,
      settings: { engine: 'duckduckgo_html', region: 'vn-vi' },
      ...over,
    })
  const searx = (over: Record<string, unknown> = {}) =>
    def({
      id: 'searxng',
      baseUrl: null,
      robotsPolicy: 'own_service',
      settings: { engine: 'searxng', baseUrlEnv: 'SEARXNG_URL', pagesPerQuery: 2 },
      ...over,
    })
  const opts = (env: Record<string, string> = {}) => ({
    respectRobots: true,
    robotsAgent: 'test-crawler',
    env,
  })

  function ctx(f: ReturnType<typeof fakeFetch>, cursor: unknown = null) {
    const checkpoints: { cursor: unknown; found: FetchRef[] }[] = []
    const c: DiscoverContext = {
      http: testHttp(f),
      area: d7,
      province: hcm,
      cell: null,
      unit: localityUnits(d7)[0]!,
      keywords: [],
      now,
      cursor,
      checkpoint: async (cur, found) => {
        checkpoints.push({ cursor: cur, found })
      },
    }
    return { c, checkpoints }
  }

  test('availability says what is missing', () => {
    expect(webSearchAdapter(def(), opts()).availability()).toEqual({ enabled: true })
    expect(webSearchAdapter(def({ enabled: false }), opts()).availability()).toEqual({
      enabled: false,
      code: 'source_disabled',
    })
    expect(webSearchAdapter(def({ settings: { engine: 'bing' } }), opts()).availability()).toEqual({
      enabled: false,
      code: 'engine_not_supported',
    })
    expect(webSearchAdapter(searx(), opts()).availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(
      webSearchAdapter(searx(), opts({ SEARXNG_URL: 'http://127.0.0.1:8888' })).availability(),
    ).toEqual({ enabled: true })
    const a = webSearchAdapter(def(), opts())
    expect(a).toMatchObject({
      id: 'duckduckgo',
      kind: 'web_page',
      granularity: 'locality',
      requestsPerUnit: SEARCH_TEMPLATES.length,
    })
    expect(
      a.map(
        stored({
          source: 'web_page',
          sourceRef: 'x',
          url: null,
          kind: 'html',
          contentType: 'text/html',
          bytes: new Uint8Array(),
          httpStatus: 200,
          fetchedAt: '',
          publishedAt: null,
        }),
      ),
    ).toBeNull()
  })

  test('DuckDuckGo: robots checked, relevant results become prioritised refs, one checkpoint per query', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nDisallow: /lite', { status: 200 })
        : html(fixture('search/ddg-results.html')),
    )
    const { c, checkpoints } = ctx(f)
    const res = await webSearchAdapter(def(), opts()).discover(c)
    const searches = f.calls.filter((x) => !x.url.endsWith('/robots.txt'))
    expect(searches).toHaveLength(SEARCH_TEMPLATES.length)
    expect(new URL(searches[0]!.url).searchParams.get('q')).toContain(Q7)
    expect(checkpoints.map((x) => x.cursor)).toEqual(
      SEARCH_TEMPLATES.map((_, i) => ({ query: i + 1 })),
    )
    // Per query: 4 relevant (the travel page is not), the URL router decides about Facebook later.
    expect(checkpoints[0]!.found.map((r) => r.url)).toEqual([
      'https://sanbongquan7.example.vn/',
      'https://www.facebook.com/sanbonghoangkim',
      'https://thegioithethao.vn/san-bong-hoang-kim-f-AbCdE',
      'https://toplist.vn/top-list/dia-chi-san-bong-nhan-tao-chat-luong-nhat-tai-tphcm-46430.htm',
    ])
    expect(checkpoints[0]!.found.map((r) => r.priority)).toEqual([64, 63, 62, 60])
    expect(checkpoints[0]!.found.every((r) => r.source === 'web_page')).toBe(true)
    expect(res.skipped).toEqual(SEARCH_TEMPLATES.map(() => 'irrelevant_result'))
    expect(res.refs).toHaveLength(4 * SEARCH_TEMPLATES.length)
  })

  test('DuckDuckGo: a challenge stops the unit with search_challenged; the cursor resumes later', async () => {
    let n = 0
    const f = fakeFetch((url) => {
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
      n++
      return n === 1
        ? html(fixture('search/ddg-results.html'))
        : new Response(fixture('search/ddg-challenge.html'), {
            status: 202,
            headers: { 'content-type': 'text/html' },
          })
    })
    const { c, checkpoints } = ctx(f)
    const err = await webSearchAdapter(def(), opts())
      .discover(c)
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('search_challenged')
    expect(checkpoints.map((x) => x.cursor)).toEqual([{ query: 1 }])
    const resumed = ctx(
      fakeFetch((url) =>
        url.endsWith('/robots.txt')
          ? new Response('', { status: 404 })
          : html(fixture('search/ddg-results.html')),
      ),
      { query: SEARCH_TEMPLATES.length - 1 },
    )
    await webSearchAdapter(def(), opts()).discover(resumed.c)
    expect(resumed.checkpoints.map((x) => x.cursor)).toEqual([{ query: SEARCH_TEMPLATES.length }])
  })

  test('DuckDuckGo: robots.txt disallowing search stops it', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nDisallow: /html', { status: 200 })
        : html(''),
    )
    const err = await webSearchAdapter(def(), opts())
      .discover(ctx(f).c)
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('robots_disallowed')
  })

  test('SearXNG: own service (no robots), JSON API, pages per query, stops at an empty page', async () => {
    const f = fakeFetch((url) => {
      const page = new URL(url).searchParams.get('pageno')
      return json(page ? { results: [] } : JSON.parse(fixture('search/searxng-results.json')))
    })
    const { c } = ctx(f)
    const res = await webSearchAdapter(
      searx(),
      opts({ SEARXNG_URL: 'http://127.0.0.1:8888' }),
    ).discover(c)
    expect(f.calls.some((x) => x.url.endsWith('/robots.txt'))).toBe(false)
    expect(f.calls).toHaveLength(SEARCH_TEMPLATES.length * 2)
    expect(f.calls[0]!.url.startsWith('http://127.0.0.1:8888/search?')).toBe(true)
    // Relevant: the pitch site, the Zalo link (blocked later by the router) and the booking listing.
    expect(res.refs.slice(0, 3).map((r) => r.url)).toEqual([
      'https://sanbongquan7.example.vn/',
      'https://zalo.me/0900100001',
      'https://datsan247.com/danh-sach-san-bai/1',
    ])
    expect(res.skipped).toEqual(SEARCH_TEMPLATES.map(() => 'irrelevant_result'))
  })

  test('SearXNG without a URL refuses to discover; fetch is not this adapter', async () => {
    const a = webSearchAdapter(searx(), opts())
    await expect(a.discover(ctx(fakeFetch(() => json({}))).c)).rejects.toMatchObject({
      code: 'source_not_configured',
    })
    await expect(
      a.fetch({ source: 'searxng', ref: 'x' }, { http: testHttp(fakeFetch(() => json({}))), now }),
    ).rejects.toMatchObject({
      code: 'source_not_implemented',
    })
  })
})

describe('rules extractor v2', () => {
  async function run(name: string, url = 'https://x.example.vn/a') {
    const raw = fixture(`rules/${name}.html`)
    const text = htmlToText(raw)
    const r = await rulesExtractor().extract({
      url,
      text,
      title: pageTitle(raw),
      images: [],
      html: raw,
    })
    const doc = stored({
      source: 'web_page',
      sourceRef: url,
      url,
      kind: 'html',
      contentType: 'text/html',
      bytes: new TextEncoder().encode(raw),
      httpStatus: 200,
      fetchedAt: '2026-12-05T00:00:00.000Z',
      publishedAt: null,
    })
    return { page: r.page, usage: r.usage, mapped: pageToCandidates(doc, r.page, 'rules-v2', text) }
  }
  const values = (c: { observations: { field: string; value: unknown }[] }, field: string) =>
    c.observations.filter((o) => o.field === field).map((o) => o.value)

  test('JSON-LD: name, address, phone, location, hours, website, photos; costs nothing', async () => {
    const { page, usage, mapped } = await run('rules-jsonld')
    expect(usage).toEqual({ inputTokens: 0, outputTokens: 0 })
    expect(page.venues).toHaveLength(1)
    expect(page.venues[0]!.confidence).toBe(0.5)
    const [c] = mapped.candidates
    expect(values(c!, 'address')).toEqual([
      '12 Nguy\u1ec5n V\u0103n Linh, P. T\u00e2n Phong, TP.HCM',
    ])
    expect(values(c!, 'phone')).toEqual(['+84900100002'])
    expect(values(c!, 'zalo')).toEqual(['+84900100002'])
    expect(values(c!, 'location')).toEqual([{ lat: 10.729, lng: 106.718, accuracyM: null }])
    expect(values(c!, 'website')).toEqual(['https://santanphong.example.vn'])
    expect(values(c!, 'photo')).toEqual([
      'https://santanphong.example.vn/a.jpg',
      'https://santanphong.example.vn/b.jpg',
    ])
    expect(values(c!, 'opening_hours')).toEqual([
      [{ days: [0, 1, 2, 3, 4, 5, 6], open: '05:00', close: '23:00' }],
    ])
    // Two prices on one line are two rows; the JSON-LD price range has no unit.
    expect(values(c!, 'price')).toEqual([
      {
        pitchType: '5',
        dayType: 'any',
        from: '00:00',
        to: '24:00',
        amountVnd: 300000,
        unit: 'hour',
      },
      {
        pitchType: '7',
        dayType: 'any',
        from: '00:00',
        to: '24:00',
        amountVnd: 500000,
        unit: 'hour',
      },
    ])
    expect(mapped.skipped).toEqual(['price_unit_unsupported'])
  })

  test('a list page: one venue per ranked heading with a labelled address or phone', async () => {
    const { page, mapped } = await run('rules-list')
    expect(page.venues.map((v) => v.name)).toEqual([
      'S\u00e2n b\u00f3ng \u0111\u00e1 Ho\u00e0ng Kim',
      'S\u00e2n b\u00f3ng mini Ph\u00fa M\u1ef9',
      'S\u00e2n c\u1ecf nh\u00e2n t\u1ea1o Sunrise',
    ])
    expect(page.venues.every((v) => v.confidence === 0.4)).toBe(true)
    const [first, second, third] = mapped.candidates
    expect(values(first!, 'price')).toEqual([
      {
        pitchType: '5',
        dayType: 'weekday',
        from: '17:00',
        to: '22:00',
        amountVnd: 450000,
        unit: 'hour',
      },
    ])
    expect(values(second!, 'phone')).toEqual(['+84900100004'])
    expect(values(third!, 'phone')).toEqual(['+84900100005'])
    expect(new Set(mapped.candidates.map((c) => c.sourceRef)).size).toBe(3)
  })

  test('a single venue page: labels, tel and Zalo links, peak and off-peak prices, map pin', async () => {
    const { page, mapped } = await run('rules-single')
    expect(page.venues).toHaveLength(1)
    expect(page.venues[0]!.name).toBe('S\u00e2n b\u00f3ng \u0111\u00e1 mini Sunrise')
    const [c] = mapped.candidates
    expect(values(c!, 'phone')).toEqual(['+84900100006', '+84900100007'])
    expect(values(c!, 'zalo')).toEqual(['+84900100007'])
    expect(values(c!, 'location')).toEqual([{ lat: 10.7385, lng: 106.7062, accuracyM: null }])
    expect(values(c!, 'price')).toEqual([
      {
        pitchType: '7',
        dayType: 'any',
        from: '17:00',
        to: '21:00',
        amountVnd: 700000,
        unit: 'hour',
      },
      {
        pitchType: '7',
        dayType: 'any',
        from: '00:00',
        to: '17:00',
        amountVnd: 400000,
        unit: 'hour',
      },
      {
        pitchType: '7',
        dayType: 'any',
        from: '21:00',
        to: '24:00',
        amountVnd: 400000,
        unit: 'hour',
      },
    ])
    expect(mapped.skipped).toEqual(['price_range'])
    expect(values(c!, 'pitch_types')).toEqual([['7', '5']])
  })

  test('a page without football words is not a venue page', async () => {
    const { page, mapped } = await run('rules-unrelated')
    expect(page.isVenuePage).toBe(false)
    expect(mapped.candidates).toEqual([])
  })

  test('map coordinates in the three link shapes; out-of-range ones are ignored', () => {
    expect(
      mapCoordinates('src="https://www.google.com/maps/embed?pb=!3d10.7385!4d106.7062"'),
    ).toEqual({ lat: 10.7385, lng: 106.7062 })
    expect(
      mapCoordinates('href="https://www.google.com/maps/place/X/@21.0285,105.8542,17z"'),
    ).toEqual({ lat: 21.0285, lng: 105.8542 })
    expect(mapCoordinates('href="https://maps.google.com/?q=16.0544,108.2022"')).toEqual({
      lat: 16.0544,
      lng: 108.2022,
    })
    expect(mapCoordinates('href="https://maps.example/?ll=10.123%2C106.456"')).toEqual({
      lat: 10.123,
      lng: 106.456,
    })
    expect(mapCoordinates('!3d99.1234!4d106.7062')).toBeNull()
    expect(mapCoordinates('no map here')).toBeNull()
  })

  test('JSON-LD edge cases: types, string address, bad geo, plain hours, no name', async () => {
    const ld = (o: unknown) =>
      `<html><head><title>San bong A</title><script type="application/ld+json">${JSON.stringify(o)}</script></head><body>san bong da</body></html>`
    const extract = async (o: unknown) => {
      const raw = ld(o)
      return (
        await rulesExtractor().extract({
          url: 'https://a.vn',
          text: htmlToText(raw),
          title: pageTitle(raw),
          images: [],
          html: raw,
        })
      ).page.venues
    }
    const [a] = await extract({
      '@type': 'SportsClub',
      name: 'San A',
      address: '1 Le Loi, Q.1',
      geo: { latitude: 0, longitude: 0 },
      openingHours: ['Mo-Fr 06:00-22:00', 3],
      url: 'ftp://x',
    })
    expect(a).toMatchObject({
      name: 'San A',
      address: '1 Le Loi, Q.1',
      location: null,
      openingHours: 'Mo-Fr 06:00-22:00',
      website: null,
    })
    const [b] = await extract({
      '@type': 'StadiumOrArena',
      name: 'San B',
      openingHours: 'Mo-Su 05:00-23:00',
      geo: { latitude: 'x', longitude: 1 },
      image: 'https://a.vn/i.jpg',
    })
    expect(b).toMatchObject({
      openingHours: 'Mo-Su 05:00-23:00',
      location: null,
      photos: ['https://a.vn/i.jpg'],
    })
    // No usable JSON-LD venue: falls back to the title.
    const [c] = await extract({ '@type': 'SportsClub' })
    expect(c).toMatchObject({ name: 'San bong A', confidence: 0.35 })
    const [d] = await extract({ '@type': 'Place', name: 'San D', address: { streetAddress: 5 } })
    expect(d!.address).toBe('5')
  })
})

describe('model-style price fields', () => {
  test('split fields are joined; unreadable rows skipped; bare thousands and duplicates handled', () => {
    const doc = stored({
      source: 'web_page',
      sourceRef: 'https://a.vn/',
      url: 'https://a.vn/',
      kind: 'html',
      contentType: 'text/html',
      bytes: new Uint8Array(),
      httpStatus: 200,
      fetchedAt: '2026-12-05T00:00:00.000Z',
      publishedAt: null,
    })
    const price = (
      p: Partial<{
        text: string
        pitch: string | null
        days: string | null
        time: string | null
        amount: string
      }>,
    ) => ({
      text: '',
      pitch: null,
      days: null,
      time: null,
      amount: '',
      ...p,
    })
    const venue = {
      name: 'San A',
      address: null,
      phones: [],
      zalo: [],
      website: null,
      prices: [
        price({ pitch: 'san 7', days: 'T2-T6', time: '17h-22h', amount: '650k/h', text: 'x' }),
        price({ pitch: 'san 7', days: 'T2-T6', time: '17h-22h', amount: '650k/h', text: 'again' }),
        price({ amount: 'lien he', text: 'San 5: 300k/h' }),
        price({ amount: 'lien he', text: 'lien he' }),
        price({ pitch: 'san 5', amount: '300', text: 'san 5 300' }),
      ],
      openingHours: null,
      pitchTypes: [],
      pitchCount: null,
      surface: null,
      lighting: null,
      parking: null,
      statusNotice: null,
      confidence: 0.8,
    }
    const out = pageToCandidates(
      doc,
      { isVenuePage: true, postDate: null, venues: [venue] },
      'llm-x',
      '',
    )
    const prices = out.candidates[0]!.observations.filter((o) => o.field === 'price')
    expect(prices.map((p) => p.value)).toEqual([
      {
        pitchType: '7',
        dayType: 'weekday',
        from: '17:00',
        to: '22:00',
        amountVnd: 650000,
        unit: 'hour',
      },
      {
        pitchType: '5',
        dayType: 'any',
        from: '00:00',
        to: '24:00',
        amountVnd: 300000,
        unit: 'hour',
      },
    ])
    // "300" alone reads as thousands with no unit: no contract price, recorded why.
    expect(out.skipped).toContain('price_unit_unsupported')
  })
})
