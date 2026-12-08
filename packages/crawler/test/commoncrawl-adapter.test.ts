import fc from 'fast-check'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { findArea, loadAreas } from '../src/area'
import type { CdxRecord } from '../src/commoncrawl/cdx'
import {
  captureRef,
  commonCrawlAdapter,
  CommonCrawlSettings,
  parseCaptureRef,
  type CommonCrawlDeps,
} from '../src/commoncrawl/adapter'
import type { CcIndex, IndexTarget } from '../src/commoncrawl/index-backends'
import { CrawlError } from '../src/errors'
import { loadRegistryConfig, type SourceDefinition } from '../src/registry'
import type { DiscoverContext, MapResult, SourceAdapter } from '../src/sources/types'
import {
  CRAWL,
  gz,
  headerOf,
  rangeResponse,
  record,
  tempDir,
  WARC_FILE,
  warcRecord,
} from './commoncrawl-helpers'
import { fakeFetch, stored, testHttp } from './helpers'

const DATA = 'https://data.commoncrawl.org'
const areas = loadAreas()
const hanoi = findArea(areas, 'ha-noi')!
const row = loadRegistryConfig().sources.find((s) => s.id === 'commoncrawl')!

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await tempDir())
})
afterEach(() => cleanup())

const def = (settings: Record<string, unknown> = {}, over: Partial<SourceDefinition> = {}) =>
  ({ ...row, settings: { ...settings }, ...over }) as SourceDefinition

const NOW = new Date('2026-12-08T00:00:00Z')

function ctx(fetchFn: ReturnType<typeof fakeFetch>, over: Partial<DiscoverContext> = {}) {
  let pages = 0
  const c: DiscoverContext = {
    http: testHttp(fetchFn, {}, async () => {
      pages++
      return true
    }),
    area: hanoi,
    cell: null,
    keywords: [],
    now: () => NOW,
    ...over,
  }
  return { c, pages: () => pages }
}

function adapter(
  d: SourceDefinition,
  over: Partial<CommonCrawlDeps> = {},
  fetchFn = fakeFetch(() => new Response('', { status: 404 })),
): SourceAdapter {
  return commonCrawlAdapter(d, {
    cacheDir: dir,
    fetch: fetchFn,
    userAgent: 'test-crawler/1.0',
    areas,
    blockedHosts: [],
    sleep: async () => {},
    ...over,
  })
}

describe('settings and availability', () => {
  test('defaults', () => {
    expect(CommonCrawlSettings.parse({})).toEqual({
      index: 'zipnum',
      cdxApiUrl: 'https://index.commoncrawl.org',
      crawls: [],
      tlds: ['vn'],
      hosts: [],
      hostCrawls: 1,
      excludeHosts: [],
      indexPagesPerRun: 120,
      maxRecordsPerRun: 300,
      maxRecordsPerHost: 25,
      liveRefetchPriority: 55,
      terms: 'https://commoncrawl.org/terms-of-use',
    })
    expect(() => CommonCrawlSettings.parse({ crawls: ['latest'] })).toThrow()
    expect(() => CommonCrawlSettings.parse({ hosts: ['not a host'] })).toThrow()
  })

  test('the registry row parses', () => {
    expect(row).toMatchObject({ adapter: 'commoncrawl', robotsPolicy: 'dataset_download' })
    const s = CommonCrawlSettings.parse(row.settings)
    expect(s.excludeHosts).toContain('sanbong.vn')
  })

  test('off, not configured, on', async () => {
    expect(adapter(def({}, { enabled: false })).availability()).toEqual({
      enabled: false,
      code: 'source_disabled',
    })
    const none = adapter(def(), { cacheDir: null })
    expect(none.availability()).toEqual({ enabled: false, code: 'source_not_configured' })
    const f = fakeFetch(() => new Response(''))
    await expect(none.discover(ctx(f).c)).rejects.toMatchObject({ code: 'source_not_configured' })
    await expect(
      none.fetch({ source: 'commoncrawl', ref: 'x' }, { http: ctx(f).c.http, now: () => NOW }),
    ).rejects.toMatchObject({ code: 'source_not_configured' })
    const on = adapter(def())
    expect(on.availability()).toEqual({ enabled: true })
    expect(on).toMatchObject({
      id: 'commoncrawl',
      kind: 'web_page',
      granularity: 'area',
      requestsPerUnit: 120,
    })
  })
})

describe('capture refs', () => {
  const r = record('https://a.vn/san-bong?x=1|2', { offset: 12, length: 34 })

  test('round trip, including a URL with a pipe', () => {
    expect(captureRef(r)).toBe(`cc|12|34|20261120101010|${WARC_FILE}|https://a.vn/san-bong?x=1|2`)
    expect(parseCaptureRef(captureRef(r))).toEqual({
      offset: 12,
      length: 34,
      timestamp: '20261120101010',
      filename: WARC_FILE,
      url: 'https://a.vn/san-bong?x=1|2',
    })
  })

  test.each([
    ['not ours', 'https://a.vn/'],
    ['too few parts', `cc|1|2|3|${WARC_FILE}`],
    ['other prefix', `xx|1|2|3|${WARC_FILE}|https://a.vn/`],
    ['negative offset', `cc|-1|2|3|${WARC_FILE}|https://a.vn/`],
    ['zero length', `cc|1|0|3|${WARC_FILE}|https://a.vn/`],
    ['huge length', `cc|1|${32 * 1024 * 1024}|3|${WARC_FILE}|https://a.vn/`],
    ['fractional', `cc|1.5|2|3|${WARC_FILE}|https://a.vn/`],
    ['foreign file', 'cc|1|2|3|https://evil.example/x.warc.gz|https://a.vn/'],
    ['path escape', 'cc|1|2|3|crawl-data/CC-MAIN-2026-47/../../x.warc.gz|https://a.vn/'],
    ['not http', `cc|1|2|3|${WARC_FILE}|ftp://a.vn/`],
  ])('rejects %s', (_, ref) => {
    expect(parseCaptureRef(ref)).toBeNull()
  })

  test('property: every valid capture round-trips', () => {
    const recordArb = fc.record({
      offset: fc.nat({ max: 2 ** 40 }),
      length: fc.integer({ min: 1, max: 16 * 1024 * 1024 }),
      timestamp: fc.stringMatching(/^\d{14}$/),
      filename: fc
        .stringMatching(/^[a-z0-9]{1,8}(\/[A-Za-z0-9_-]{1,8}){0,3}$/)
        .map((p) => `crawl-data/CC-MAIN-2026-47/${p}.warc.gz`),
      url: fc
        .tuple(fc.webUrl({ withQueryParameters: true, withFragments: true }), fc.boolean())
        .map(([u, pipe]) => (pipe ? `${u}|x|y` : u)),
    })
    fc.assert(
      fc.property(recordArb, (r) => {
        expect(parseCaptureRef(captureRef(r))).toEqual(r)
      }),
    )
  })
})

describe('discover', () => {
  type Pages = Record<string, CdxRecord[][]>
  const key = (crawl: string, t: IndexTarget) => `${crawl}:${t.kind === 'tld' ? t.tld : t.host}`

  function fakeIndex(pages: Pages, opts: { crawls?: string[]; busyAt?: string } = {}) {
    const read: string[] = []
    const index: CcIndex = {
      kind: 'zipnum',
      crawls: async () => opts.crawls ?? [CRAWL, 'CC-MAIN-2026-43'],
      pageCount: async (_io, crawl, t) => pages[key(crawl, t)]?.length ?? 0,
      page: async (_io, crawl, t, n) => {
        const k = `${key(crawl, t)}#${n}`
        if (k === opts.busyAt) throw new CrawlError('upstream_busy', true)
        read.push(k)
        return pages[key(crawl, t)]?.[n] ?? []
      },
    }
    return { index, read }
  }

  const pages: Pages = {
    [`${CRAWL}:datsan247.com`]: [[record('https://datsan247.com/san-bong-hanoi-a')]],
    'CC-MAIN-2026-43:datsan247.com': [[record('https://datsan247.com/san-bong-hanoi-b')]],
    [`${CRAWL}:vn`]: [
      [
        record('https://a.vn/san-bong-hanoi-omega'),
        record('https://a.vn/san-bong-zeta'),
        record('https://b.vn/san-bong-saigon-x'),
        record('https://a.vn/about'),
      ],
      [record('https://c.vn/san-futsal-delta'), record('https://sanbong.vn/san-bong-p')],
    ],
  }

  test('reads hosts over recent crawls, then the TLD; refs for this area', async () => {
    const { index, read } = fakeIndex(pages)
    const a = adapter(
      def({ hosts: ['datsan247.com'], hostCrawls: 2, excludeHosts: ['sanbong.vn'] }),
      { index },
    )
    const { c } = ctx(fakeFetch(() => new Response('')))
    const r = await a.discover(c)
    expect(read).toEqual([
      `${CRAWL}:datsan247.com#0`,
      'CC-MAIN-2026-43:datsan247.com#0',
      `${CRAWL}:vn#0`,
      `${CRAWL}:vn#1`,
    ])
    expect(r.documents).toEqual([])
    // URLs naming the area first, then URLs naming none; index (SURT) order within each.
    expect(r.refs.map((x) => parseCaptureRef(x.ref)!.url)).toEqual([
      'https://datsan247.com/san-bong-hanoi-a',
      'https://datsan247.com/san-bong-hanoi-b',
      'https://a.vn/san-bong-hanoi-omega',
      'https://a.vn/san-bong-zeta',
      'https://c.vn/san-futsal-delta',
    ])
    expect(r.refs.every((x) => x.source === 'commoncrawl' && x.url === undefined)).toBe(true)
    expect(r.skipped).toEqual(['cc_other_area'])
    expect(r.stats).toEqual({ cc_index_pages: 4, cc_captures_matched: 6 })
  })

  test('captures the registry would not fetch live are not read from the archive', async () => {
    const { index } = fakeIndex(pages)
    const a = adapter(
      def({ hosts: ['datsan247.com'], hostCrawls: 2, excludeHosts: ['sanbong.vn'] }),
      {
        index,
        route: (url) =>
          url.startsWith('https://datsan247.com/')
            ? { skip: 'outside_allowed_paths' }
            : url.startsWith('https://c.vn/')
              ? { skip: 'blocked_host' }
              : { sourceId: 'web_page' },
      },
    )
    const r = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(r.refs.map((x) => parseCaptureRef(x.ref)!.url)).toEqual([
      'https://a.vn/san-bong-hanoi-omega',
      'https://a.vn/san-bong-zeta',
    ])
    expect([...r.skipped!].sort()).toEqual([
      'cc_blocked_host',
      'cc_other_area',
      // One capture of the host in each of the two crawls.
      'cc_outside_allowed_paths',
      'cc_outside_allowed_paths',
    ])
  })

  test('caps per host and per run become skip reasons', async () => {
    const { index } = fakeIndex(pages)
    const a = adapter(
      def({ hosts: ['datsan247.com'], hostCrawls: 2, maxRecordsPerHost: 1, maxRecordsPerRun: 1 }),
      { index },
    )
    const r = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(r.refs.map((x) => parseCaptureRef(x.ref)!.url)).toEqual([
      'https://datsan247.com/san-bong-hanoi-a',
    ])
    const counts: Record<string, number> = {}
    for (const k of r.skipped!) counts[k] = (counts[k] ?? 0) + 1
    expect(counts).toEqual({ cc_other_area: 1, cc_host_cap: 1, cc_run_cap: 4 })
  })

  test('the page budget spreads a scan over runs', async () => {
    const { index, read } = fakeIndex(pages)
    const a = adapter(def({ indexPagesPerRun: 1, crawls: [CRAWL] }), { index })
    const first = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(first.stats).toEqual({
      cc_index_pages: 1,
      cc_scans_incomplete: 1,
      cc_captures_matched: 3,
    })
    const second = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(second.stats).toMatchObject({ cc_index_pages: 1, cc_captures_matched: 5 })
    expect(second.stats!.cc_scans_incomplete).toBeUndefined()
    expect(read).toEqual([`${CRAWL}:vn#0`, `${CRAWL}:vn#1`])
  })

  test('a busy index ends reading for this run; later targets come from saved scans', async () => {
    const { index } = fakeIndex(pages, { busyAt: `${CRAWL}:datsan247.com#0` })
    const a = adapter(def({ hosts: ['datsan247.com'], hostCrawls: 1 }), { index })
    const r = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(r.stats).toEqual({ cc_index_busy: 1, cc_scans_incomplete: 2 })
    expect(r.refs).toEqual([])
  })

  test('another process scanning: reads what is saved, advances nothing', async () => {
    const { index, read } = fakeIndex(pages)
    const a = adapter(def({ crawls: [CRAWL] }), { index })
    await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    await mkdir(join(dir, 'commoncrawl'), { recursive: true })
    await writeFile(join(dir, 'commoncrawl', 'scan.lock'), String(NOW.getTime()))
    const before = read.length
    const r = await a.discover(ctx(fakeFetch(() => new Response(''))).c)
    expect(read.length).toBe(before)
    expect(r.refs).toHaveLength(4)
    expect(r.stats).toEqual({ cc_captures_matched: 5 })
    // Nothing saved for a target yet: incomplete.
    const b = adapter(def({ crawls: [CRAWL], tlds: ['com'] }), { index })
    expect((await b.discover(ctx(fakeFetch(() => new Response(''))).c)).stats).toEqual({
      cc_scans_incomplete: 1,
    })
  })

  test('no crawl to read: index_unavailable (retryable)', async () => {
    const { index } = fakeIndex(pages, { crawls: [] })
    await expect(
      adapter(def(), { index }).discover(ctx(fakeFetch(() => new Response(''))).c),
    ).rejects.toMatchObject({ code: 'index_unavailable', retryable: true })
  })

  test('the configured backend is used: CDX API', async () => {
    const f = fakeFetch((url) =>
      url.startsWith('https://cdx.example/') ? new Response('', { status: 404 }) : new Response(''),
    )
    const a = adapter(
      def({ index: 'cdx_api', cdxApiUrl: 'https://cdx.example', crawls: [CRAWL] }),
      {},
    )
    const r = await a.discover(ctx(f).c)
    expect(f.calls.map((x) => x.url)).toEqual([
      `https://cdx.example/${CRAWL}-index?url=*.vn&output=json&showNumPages=true`,
    ])
    expect(r.refs).toEqual([])
  })

  test('the configured backend is used: zipnum on the row base URL', async () => {
    const f = fakeFetch(() => new Response('', { status: 404 }))
    const a = adapter(def({ crawls: [CRAWL] }, { baseUrl: 'https://mirror.example/' }), {}, f)
    await a.discover(ctx(f).c)
    expect(f.calls.map((x) => x.url)).toEqual([
      `https://mirror.example/cc-index/collections/${CRAWL}/indexes/cluster.idx`,
    ])
  })
})

describe('fetch', () => {
  const page = (o: Parameters<typeof warcRecord>[0]) => gz(warcRecord(o))
  const body =
    '<html><head><title>San Zeta</title><script>var t="x"</script>' +
    '<script type="application/ld+json">{"@type":"Place"}</script></head><body>hi</body></html>'

  function host(members: Uint8Array[]) {
    const junk = new Uint8Array(100).fill(7)
    const parts = [junk, ...members]
    const file = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    const refs: string[] = []
    let at = 0
    for (const [i, p] of parts.entries()) {
      file.set(p, at)
      if (i > 0)
        refs.push(
          captureRef(record(`https://a.vn/san-bong-${i}`, { offset: at, length: p.length })),
        )
      at += p.length
    }
    const f = fakeFetch((url, init) =>
      url === `${DATA}/${WARC_FILE}`
        ? rangeResponse(file, headerOf(init, 'range'))
        : new Response('', { status: 404 }),
    )
    return { f, refs }
  }

  test('reads the capture by range, strips scripts, keeps JSON-LD; cached on disk', async () => {
    const { f, refs } = host([page({ body, url: 'https://a.vn/san-bong-1' })])
    const a = adapter(def(), {}, f)
    const { c, pages } = ctx(f)
    const fc1 = { http: c.http, now: () => NOW }
    const doc = await a.fetch({ source: 'commoncrawl', ref: refs[0]! }, fc1)
    expect(doc).toMatchObject({
      source: 'web_page',
      sourceRef: 'https://a.vn/san-bong-1',
      url: 'https://a.vn/san-bong-1',
      kind: 'html',
      contentType: 'text/html',
      httpStatus: 200,
      fetchedAt: NOW.toISOString(),
      publishedAt: '2026-11-20T10:10:10.000Z',
    })
    const text = new TextDecoder().decode(doc.bytes)
    expect(text).not.toContain('var t')
    expect(text).toContain('application/ld+json')
    expect(headerOf(f.calls[0]!.init, 'range')).toMatch(/^bytes=100-\d+$/)
    expect(pages()).toBe(1)
    const again = await adapter(def(), {}, f).fetch({ source: 'commoncrawl', ref: refs[0]! }, fc1)
    expect(again.bytes).toEqual(doc.bytes)
    expect(f.calls).toHaveLength(1)
  })

  test('a page date wins over the capture date; no date at all: now', async () => {
    const dated =
      '<html><head><meta property="article:published_time" content="2025-03-01T00:00:00Z"></head></html>'
    const { f, refs } = host([page({ body: dated }), page({ body: '<p>x</p>', date: null })])
    const a = adapter(def(), {}, f)
    const fc1 = { http: ctx(f).c.http, now: () => NOW }
    expect((await a.fetch({ source: 'commoncrawl', ref: refs[0]! }, fc1)).publishedAt).toBe(
      '2025-03-01T00:00:00.000Z',
    )
    expect((await a.fetch({ source: 'commoncrawl', ref: refs[1]! }, fc1)).publishedAt).toBe(
      NOW.toISOString(),
    )
  })

  test('without a content type the page counts as HTML; XHTML too', async () => {
    const { f, refs } = host([
      page({ body: '<p>x</p>', httpHeaders: {} }),
      page({ body: '<p>y</p>', httpHeaders: { 'Content-Type': 'application/xhtml+xml' } }),
    ])
    const a = adapter(def(), {}, f)
    const fc1 = { http: ctx(f).c.http, now: () => NOW }
    expect((await a.fetch({ source: 'commoncrawl', ref: refs[0]! }, fc1)).kind).toBe('html')
    expect((await a.fetch({ source: 'commoncrawl', ref: refs[1]! }, fc1)).kind).toBe('html')
  })

  test.each([
    ['archived error page', { status: '404 Not Found', body: 'x' }, 'archived_not_ok'],
    [
      'not a page',
      { body: '%PDF', httpHeaders: { 'Content-Type': 'application/pdf' } },
      'unsupported_content_type',
    ],
    ['a request record', { type: 'request' }, 'warc_not_response'],
  ])('%s -> %s', async (_, o, code) => {
    const { f, refs } = host([page(o)])
    await expect(
      adapter(def(), {}, f).fetch(
        { source: 'commoncrawl', ref: refs[0]! },
        { http: ctx(f).c.http, now: () => NOW },
      ),
    ).rejects.toMatchObject({ code })
  })

  test('a bad ref and a wrong-sized answer', async () => {
    const f = fakeFetch(() => new Response('short', { status: 200 }))
    const a = adapter(def(), {}, f)
    const fc1 = { http: ctx(f).c.http, now: () => NOW }
    await expect(a.fetch({ source: 'commoncrawl', ref: 'nope' }, fc1)).rejects.toMatchObject({
      code: 'invalid_ref',
    })
    const ref = captureRef(record('https://a.vn/x', { offset: 0, length: 50 }))
    await expect(a.fetch({ source: 'commoncrawl', ref }, fc1)).rejects.toMatchObject({
      code: 'upstream_invalid',
      retryable: true,
    })
  })
})

describe('map and follow-ups', () => {
  const doc = (url: string | null) =>
    stored({
      source: 'web_page',
      sourceRef: url ?? 'x',
      url,
      kind: 'html',
      contentType: 'text/html',
      bytes: new TextEncoder().encode('<p>x</p>'),
      httpStatus: 200,
      fetchedAt: NOW.toISOString(),
      publishedAt: null,
    })
  const mapped = (n: number): MapResult => ({
    candidates: Array.from({ length: n }, () => ({}) as MapResult['candidates'][number]),
    followUps: [],
    skipped: [],
  })

  test('a directory page goes to its parser; others to the extractor (null)', () => {
    const parsed: MapResult = { candidates: [], followUps: [], skipped: ['from_site'] }
    const site = { map: () => parsed } as unknown as SourceAdapter
    const a = adapter(def(), {
      parserFor: (url) => (url.startsWith('https://datsan247.com/') ? site : null),
    })
    expect(a.map(doc('https://datsan247.com/x'))).toBe(parsed)
    expect(a.map(doc('https://a.vn/x'))).toBeNull()
    expect(a.map(doc(null))).toBeNull()
    expect(adapter(def()).map(doc('https://datsan247.com/x'))).toBeNull()
  })

  test('a page with a venue offers its live URL to the frontier', () => {
    const a = adapter(def())
    expect(a.followUpsAfterExtract!(doc('https://a.vn/x'), mapped(1))).toEqual([
      { source: 'web_page', ref: 'https://a.vn/x', url: 'https://a.vn/x', priority: 55 },
    ])
    expect(a.followUpsAfterExtract!(doc('https://a.vn/x'), mapped(0))).toEqual([])
    expect(a.followUpsAfterExtract!(doc(null), mapped(1))).toEqual([])
    expect(
      adapter(def({ liveRefetchPriority: 0 })).followUpsAfterExtract!(
        doc('https://a.vn/x'),
        mapped(1),
      ),
    ).toEqual([])
  })
})
