import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  canonicalUrl,
  hostOf,
  loadRegistryConfig,
  memorySourceRegistry,
  pathAllowed,
  SourceDefinition,
  urlRouter,
} from '../src/registry'
import { buildSources } from '../src/sources'

const def = (over: Record<string, unknown> = {}) =>
  SourceDefinition.parse({
    id: 'site_a',
    adapter: 'directory',
    candidateSource: 'directory_site',
    baseUrl: 'https://www.site-a.vn',
    allowedPaths: ['/san/*', '/*-f-*'],
    rateLimitMs: 3000,
    settings: { parser: 'thegioithethao' },
    ...over,
  })

describe('registry config', () => {
  test('the shipped config parses and every directory names a parser that exists', () => {
    const cfg = loadRegistryConfig()
    const ids = cfg.sources.map((s) => s.id)
    expect(ids).toEqual(
      expect.arrayContaining([
        'osm',
        'web_page',
        'searxng',
        'duckduckgo',
        'thegioithethao',
        'toplist',
        'datsan247',
      ]),
    )
    const sources = buildSources({
      googlePlacesApiKey: undefined,
      webPage: { respectRobots: true, robotsAgent: 'x', maxImagesPerPage: 0, maxImageBytes: 1 },
      registry: cfg.sources,
      env: {},
    })
    for (const d of cfg.sources.filter((s) => s.adapter === 'directory')) {
      const a = sources[d.id]!.availability()
      if (d.enabled) expect(a).toEqual({ enabled: true })
      else {
        // Built, and off until its accuracy is measured (ADR 0087).
        if (d.settings.parser) {
          expect(a).toEqual({ enabled: false, code: 'source_disabled' })
          expect(d.trust).toBe('probation')
          continue
        }
        // Kept as a record of the decision: no parser, and the reason in the description.
        expect(a).toEqual({ enabled: false, code: 'parser_not_found' })
        expect(d.description).toMatch(/^Disabled: .*2026-12-23/)
      }
    }
    // Keyless sources only: Places and SearXNG say why they are off.
    expect(sources.google_places!.availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(sources.searxng!.availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(sources.facebook_page!.availability().enabled).toBe(false)
  })

  test('defaults fill in', () => {
    const d = SourceDefinition.parse({
      id: 'web_x',
      adapter: 'web_page',
      candidateSource: 'web_page',
      rateLimitMs: 1000,
    })
    expect(d).toMatchObject({
      description: '',
      baseUrl: null,
      allowedPaths: [],
      robotsPolicy: 'respect',
      enabled: true,
      granularity: 'area',
      cellSizeKm: null,
      recrawlDays: 30,
      priority: 50,
      settings: {},
    })
  })

  test.each([
    ['bad id', { id: 'Bad-Id' }],
    ['one-letter id', { id: 'a' }],
    ['unknown adapter', { adapter: 'ftp' }],
    ['unknown candidate source', { candidateSource: 'yelp' }],
    ['non-http base url', { baseUrl: 'ftp://x.vn' }],
    ['relative allowed path', { allowedPaths: ['san/*'] }],
    ['rate below 100 ms', { rateLimitMs: 50 }],
    ['fractional rate', { rateLimitMs: 1000.5 }],
    ['unknown robots policy', { robotsPolicy: 'ignore' }],
    ['priority above 100', { priority: 101 }],
    ['recrawl of 0 days', { recrawlDays: 0 }],
    ['directory without base url', { baseUrl: null }],
  ])('refuses a definition with %s', (_name, over) => {
    expect(() => def(over)).toThrow()
  })

  test('refuses duplicate ids and an empty source list', () => {
    expect(() => loadRegistryConfig({ sources: [def(), def()] })).toThrow(/unique/)
    expect(() => loadRegistryConfig({ sources: [] })).toThrow()
    expect(loadRegistryConfig({ sources: [def()] }).blockedHosts).toEqual([])
  })
})

describe('memory source registry', () => {
  test('sync inserts, updates settings, keeps the operator switch and the stats', async () => {
    const r = memorySourceRegistry()
    await r.sync([def()])
    expect((await r.list())[0]).toMatchObject({
      id: 'site_a',
      enabled: true,
      lastRunId: null,
      lastStats: {},
    })
    r.rows.set('site_a', { ...r.rows.get('site_a')!, enabled: false })
    await r.recordRun('site_a', {
      runId: 'run-1',
      status: 'succeeded',
      finishedAt: '2026-12-05T01:00:00.000Z',
      stats: { candidates: 3 },
    })
    await r.sync([def({ rateLimitMs: 5000, enabled: true }), def({ id: 'site_b' })])
    const [a, b] = await r.list()
    expect(a).toMatchObject({
      id: 'site_a',
      enabled: false,
      rateLimitMs: 5000,
      lastRunId: 'run-1',
      lastStatus: 'succeeded',
      lastStats: { candidates: 3 },
    })
    expect(b!.id).toBe('site_b')
    await r.recordRun('missing', { runId: 'x', status: 'failed', finishedAt: 'x', stats: {} })
    expect(r.rows.has('missing')).toBe(false)
  })
})

describe('canonicalUrl', () => {
  test.each([
    ['https://WWW.Example.VN/San/', 'https://example.vn/San'],
    ['http://example.vn:80/a?b=2&a=1#frag', 'https://example.vn/a?a=1&b=2'],
    ['https://example.vn/a?utm_source=x&fbclid=y&id=3&zarsrc=31', 'https://example.vn/a?id=3'],
    ['https://example.vn', 'https://example.vn/'],
    ['https://example.vn//a///b/', 'https://example.vn/a/b'],
    ['https://example.vn:8443/a', 'https://example.vn:8443/a'],
    ['https://example.vn./a', 'https://example.vn/a'],
    ['  https://example.vn/a  ', 'https://example.vn/a'],
    ['https://example.vn/a?q=s%C3%A2n', 'https://example.vn/a?q=s%C3%A2n'],
  ])('%s -> %s', (input, expected) => {
    expect(canonicalUrl(input)).toBe(expected)
  })

  test.each([
    ['mailto:a@b.vn'],
    ['ftp://example.vn/a'],
    ['not a url'],
    ['https://user:pw@example.vn/'],
    [''],
  ])('refuses %s', (input) => {
    expect(canonicalUrl(input)).toBeNull()
  })

  test('property: canonical form is a fixed point', () => {
    fc.assert(
      fc.property(fc.webUrl({ withQueryParameters: true, withFragments: true }), (url) => {
        const c = canonicalUrl(url)
        if (c !== null) expect(canonicalUrl(c)).toBe(c)
      }),
    )
  })

  test('hostOf drops www and lowercases', () => {
    expect(hostOf('https://WWW.Toplist.vn/x')).toBe('toplist.vn')
  })
})

describe('pathAllowed', () => {
  test.each([
    [[], '/anything', true],
    [['/san/*'], '/san/abc', true],
    [['/san/*'], '/tin-tuc/abc', false],
    [['/*-f-*'], '/san-bong-hoang-long-f-JmhZH', true],
    [['/*-f-*'], '/san-the-thao?id=1', false],
    [['/top-list/*.htm$'], '/top-list/san-bong-46430.htm', true],
    [['/top-list/*.htm$'], '/top-list/san-bong-46430.htm?x=1', false],
  ])('%j allows %s: %s', (patterns, path, expected) => {
    expect(pathAllowed(patterns, path)).toBe(expected)
  })
})

describe('urlRouter', () => {
  const route = urlRouter({ blockedHosts: ['facebook.com', 'zalo.me'] }, [
    def(),
    def({ id: 'off_site', baseUrl: 'https://other.vn', enabled: false, allowedPaths: [] }),
    { id: 'web_x', adapter: 'web_page', baseUrl: null, allowedPaths: [], enabled: true },
  ])

  test.each([
    ['https://site-a.vn/san/abc', { sourceId: 'site_a' }],
    ['https://www.site-a.vn/x-f-ABCDE', { sourceId: 'site_a' }],
    ['https://m.site-a.vn/san/abc', { sourceId: 'site_a' }],
    ['https://site-a.vn/tin-tuc/abc', { skip: 'outside_allowed_paths' }],
    ['https://other.vn/anything', { sourceId: 'off_site' }],
    ['https://m.facebook.com/sanbong', { skip: 'blocked_host' }],
    ['https://zalo.me/0912345678', { skip: 'blocked_host' }],
    ['https://notfacebook.com/x', { sourceId: 'web_page' }],
    ['javascript:alert(1)', { skip: 'unsupported_url' }],
    ['https://sanbong.example.vn/', { sourceId: 'web_page' }],
  ])('%s', (url, expected) => {
    expect(route(url)).toEqual(expected)
  })

  test('the fallback source is configurable', () => {
    expect(urlRouter({ blockedHosts: [] }, [], 'web_x')('https://a.vn/')).toEqual({
      sourceId: 'web_x',
    })
  })
})
