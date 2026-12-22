import { SEARCH_TEMPLATES } from '../src/search/queries'
import { describe, expect, test } from 'vitest'
import { Area, findArea, loadAreas, localityUnits } from '../src/area'
import { QUEUES } from '../src/pipeline'
import { loadRegistryConfig, type SourceDefinition } from '../src/registry'
import { fakeFetch, fixture, html } from './helpers'
import { area as testArea, setup } from './pipeline-harness'

/*
 * Vietnam-scope flows: keyless discovery through search and directories, the URL frontier,
 * per-unit state (resume, incremental), conditional requests and the scope gate.
 */

const all = loadAreas()
const areas = [findArea(all, 'ho-chi-minh-city')!, findArea(all, 'hcmc-district-7')!]
const registry = loadRegistryConfig().sources
const DAY = 24 * 60 * 60_000
const SEARCHES = localityUnits(areas[1]!).length

const robots404 = () => new Response('', { status: 404 })

/** The web as the keyless sources see it: DuckDuckGo results and the pages they point to. */
function web(over: { ddg?: (n: number) => Response; venue?: () => Response } = {}) {
  let searches = 0
  return fakeFetch((url) => {
    const u = new URL(url)
    if (u.pathname === '/robots.txt') return robots404()
    if (u.hostname === 'html.duckduckgo.com') {
      searches++
      return over.ddg ? over.ddg(searches) : html(fixture('search/ddg-results.html'))
    }
    if (u.hostname === 'sanbongquan7.example.vn')
      return over.venue ? over.venue() : html(fixture('rules/rules-single.html'))
    if (u.hostname === 'thegioithethao.vn')
      return html(fixture('sites/tgtt-detail-binh-duong.html'))
    if (u.hostname === 'toplist.vn') return html(fixture('sites/toplist-article-hcm.html'))
    return new Response('', { status: 404 })
  })
}

const pageCalls = (f: ReturnType<typeof fakeFetch>, host: string) =>
  f.calls.filter((c) => new URL(c.url).hostname === host && !c.url.endsWith('/robots.txt'))

describe('keyless discovery through search', () => {
  test('search results are routed: venue pages, directory pages, blocked hosts; each URL fetched once', async () => {
    const f = web()
    const s = setup({ fetch: f, areas, registry, route: true })
    const run = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    expect(run).toMatchObject({ sourceId: 'duckduckgo', source: 'web_page' })
    await s.drain()
    const r = s.run(run.id)
    expect(r.status).toBe('succeeded')
    expect(pageCalls(f, 'html.duckduckgo.com')).toHaveLength(SEARCH_TEMPLATES.length * SEARCHES)
    // All queries find the same five results: one fetch per page, the travel page never.
    expect(pageCalls(f, 'sanbongquan7.example.vn')).toHaveLength(1)
    expect(pageCalls(f, 'thegioithethao.vn')).toHaveLength(1)
    expect(pageCalls(f, 'toplist.vn')).toHaveLength(1)
    expect(pageCalls(f, 'dulich.example.vn')).toHaveLength(0)
    expect(f.calls.some((c) => c.url.includes('facebook.com'))).toBe(false)
    // The directory detail page is a venue in former Binh Duong: outside District 7.
    expect(r.reasons).toMatchObject({
      blocked_host: SEARCH_TEMPLATES.length,
      irrelevant_result: SEARCH_TEMPLATES.length,
      price_range: 1,
      outside_area: 1,
    })
    // One venue page and four list items.
    expect(r.counters.candidates).toBe(5)
    expect(r.outcomes).toEqual({ dry_run: 5 })
    const sources = s.dry.received.map((c) => c.source).sort()
    expect(sources).toEqual([
      'directory_site',
      'directory_site',
      'directory_site',
      'directory_site',
      'web_page',
    ])
    // The unit is done; the frontier holds the four fetched pages with their validators.
    const unit = localityUnits(areas[1]!)[0]!.key
    expect(await s.cells.get('hcmc-district-7', 'duckduckgo', unit)).toMatchObject({
      status: 'done',
      found: 4 * SEARCH_TEMPLATES.length,
    })
    expect(
      [...s.frontier.entries.values()]
        .map((e) => `${e.sourceId}:${e.status}:${e.etag === null}`)
        .sort(),
    ).toEqual(['thegioithethao:done:true', 'toplist:done:true', 'web_page:done:true'])
  })

  test('incremental: a second run skips units and pages that are not due; force re-discovers', async () => {
    const f = web()
    const s = setup({ fetch: f, areas, registry, route: true })
    const first = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const before = f.calls.length

    const second = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'schedule',
      dryRun: true,
    })
    await s.drain()
    expect(f.calls.length).toBe(before)
    expect(s.run(second.id)).toMatchObject({ status: 'succeeded', reasons: { units_not_due: 1 } })

    const forced = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    await s.drain()
    // Searched again, but the pages found are not due for 30 days: nothing fetched.
    expect(pageCalls(f, 'html.duckduckgo.com')).toHaveLength(2 * SEARCH_TEMPLATES.length * SEARCHES)
    expect(pageCalls(f, 'sanbongquan7.example.vn')).toHaveLength(1)
    expect(s.run(forced.id).counters.candidates ?? 0).toBe(0)
    expect(s.run(first.id).counters.candidates).toBe(5)
  })

  test('a challenge stops the unit; the next run resumes at the query it stopped at', async () => {
    const challenge = () =>
      new Response(fixture('search/ddg-challenge.html'), {
        status: 202,
        headers: { 'content-type': 'text/html' },
      })
    let block = true
    const f = web({
      ddg: (n) => (block && n >= 2 ? challenge() : html(fixture('search/ddg-results.html'))),
    })
    const s = setup({ fetch: f, areas, registry, route: true })
    const a = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(a.id).reasons).toMatchObject({ search_challenged: 1 })
    expect(s.run(a.id).counters.candidates).toBe(5) // pages found by the first query were kept
    const unit = localityUnits(areas[1]!)[0]!.key
    expect(await s.cells.get('hcmc-district-7', 'duckduckgo', unit)).toMatchObject({
      status: 'failed',
      attempts: 1,
      cursor: { query: 1 },
      lastErrorCode: 'search_challenged',
    })

    // Before the backoff ends the unit is not due; after it, the run resumes at query 2.
    const early = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'schedule',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(early.id).reasons).toMatchObject({ units_not_due: 1 })
    block = false
    s.advance(2 * 60 * 60_000)
    const searched = pageCalls(f, 'html.duckduckgo.com').length
    await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'schedule',
      dryRun: true,
    })
    await s.drain()
    expect(pageCalls(f, 'html.duckduckgo.com').length - searched).toBe(SEARCH_TEMPLATES.length - 1)
    expect(await s.cells.get('hcmc-district-7', 'duckduckgo', unit)).toMatchObject({
      status: 'done',
      cursor: null,
      attempts: 0,
    })
  })

  test('maxUnits caps the units one run claims; the rest stay due', async () => {
    const f = web()
    const s = setup({ fetch: f, areas, registry, route: true })
    const units = localityUnits(areas[0]!)
    const run = await s.pipeline.startRun({
      areaId: 'ho-chi-minh-city',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
      maxUnits: 2,
    })
    await s.drain()
    expect(pageCalls(f, 'html.duckduckgo.com')).toHaveLength(2 * SEARCH_TEMPLATES.length)
    expect(s.run(run.id).reasons).toMatchObject({ units_deferred: units.length - 2 })
    expect(await s.cells.get('ho-chi-minh-city', 'duckduckgo', units[2]!.key)).toMatchObject({
      status: 'pending',
    })
  })
})

describe('frontier fetches', () => {
  test('conditional requests: a 304 keeps the stored validators and counts as not modified', async () => {
    let etagSeen: string | null = null
    const f = web({
      venue: () =>
        new Response(fixture('rules/rules-single.html'), {
          headers: { 'content-type': 'text/html', etag: '"v1"' },
        }),
    })
    const conditional = fakeFetch((url, init) => {
      if (new URL(url).hostname === 'sanbongquan7.example.vn' && !url.endsWith('/robots.txt')) {
        etagSeen = new Headers(init?.headers).get('if-none-match')
        if (etagSeen === '"v1"') return new Response(null, { status: 304 })
      }
      return f(url, init)
    })
    const s = setup({ fetch: conditional, areas, registry, route: true })
    await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const entry = [...s.frontier.entries.values()].find(
      (e) => e.host === 'sanbongquan7.example.vn',
    )!
    expect(entry).toMatchObject({ status: 'done', etag: '"v1"' })

    s.advance(31 * DAY)
    const again = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'schedule',
      dryRun: true,
    })
    await s.drain()
    expect(etagSeen).toBe('"v1"')
    expect(s.run(again.id).reasons).toMatchObject({ not_modified: 1 })
    expect(s.frontier.entries.get(entry.id)).toMatchObject({
      status: 'done',
      etag: '"v1"',
      attempts: 0,
    })
  })

  test('a page that keeps failing backs off in the frontier and is retried by a later run', async () => {
    const f = web({ venue: () => new Response('', { status: 500 }) })
    const s = setup({ fetch: f, areas, registry, route: true })
    const a = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const entry = [...s.frontier.entries.values()].find(
      (e) => e.host === 'sanbongquan7.example.vn',
    )!
    expect(entry).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastErrorCode: 'upstream_error',
      leaseRunId: null,
    })
    expect(s.run(a.id).reasons).toMatchObject({ upstream_error: 1 })

    // A later run of the same source and area picks the leftover page up once it is due.
    s.advance(31 * 60_000)
    const calls = pageCalls(f, 'sanbongquan7.example.vn').length
    await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'schedule',
      dryRun: true,
    })
    await s.drain()
    expect(pageCalls(f, 'sanbongquan7.example.vn').length).toBeGreaterThan(calls)
    expect(s.frontier.entries.get(entry.id)!.attempts).toBe(2)
  })

  test('a disabled target source skips its URLs with a reason', async () => {
    const off: SourceDefinition[] = registry.map((d) =>
      d.id === 'toplist' ? { ...d, enabled: false } : d,
    )
    const f = web()
    const s = setup({ fetch: f, areas, registry: off, route: true })
    const run = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(pageCalls(f, 'toplist.vn')).toHaveLength(0)
    expect(s.run(run.id).reasons).toMatchObject({ source_disabled: SEARCH_TEMPLATES.length })
  })
})

describe('directories and the scope gate', () => {
  test('a directory crawl: listing per province, detail pages through the frontier', async () => {
    const listing = fixture('sites/tgtt-listing-hcm.html')
    const last = listing.replace(/<ul class="pagination[\s\S]*?<\/ul>/, '')
    const f = fakeFetch((url) => {
      const u = new URL(url)
      if (u.pathname === '/robots.txt') return robots404()
      if (u.pathname === '/san-the-thao')
        return html(
          u.searchParams.get('city_id') === '79'
            ? last
            : u.searchParams.get('city_id')
              ? last.replace(/playground-item/g, 'x')
              : listing,
        )
      // Binh Duong merged into Ho Chi Minh City in 2025: inside the area.
      return html(fixture('sites/tgtt-detail-binh-duong.html'))
    })
    const s = setup({ fetch: f, areas, registry, route: true })
    const run = await s.pipeline.startRun({
      areaId: 'ho-chi-minh-city',
      source: 'thegioithethao',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const r = s.run(run.id)
    expect(r.status).toBe('succeeded')
    const details = f.calls.filter((c) => /-f-[A-Za-z0-9]{5}$/.test(c.url))
    expect(details.length).toBeGreaterThan(3)
    expect(r.counters.candidates).toBe(details.length)
    expect(s.dry.received.every((c) => c.source === 'directory_site')).toBe(true)
    expect(await s.cells.get('ho-chi-minh-city', 'thegioithethao', 'area')).toMatchObject({
      status: 'done',
    })

    // A forced rerun reads the listing again but leaves the fetched pages until they are due.
    const again = await s.pipeline.startRun({
      areaId: 'ho-chi-minh-city',
      source: 'thegioithethao',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    await s.drain()
    expect(f.calls.filter((c) => /-f-[A-Za-z0-9]{5}$/.test(c.url))).toHaveLength(details.length)
    expect(s.run(again.id).reasons).toMatchObject({ pages_not_due: details.length })
  })

  test('the gate drops a venue whose map pin is outside Vietnam', async () => {
    const bangkok = fixture('rules/rules-single.html').replace(
      '!3d10.7385!4d106.7062',
      '!3d13.7563!4d100.5018',
    )
    const f = fakeFetch((url) => (url.endsWith('/robots.txt') ? robots404() : html(bangkok)))
    const s = setup({ fetch: f, seeds: ['https://sanbong.example.vn/'] })
    const run = await s.pipeline.startRun({
      areaId: testArea.id,
      source: 'web_page',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(run.id).reasons).toMatchObject({ outside_vietnam: 1 })
    expect(s.dry.received).toHaveLength(0)
  })

  test('a discover job for a unit the area does not have fails with a code', async () => {
    const s = setup({ fetch: web(), areas, registry, route: true })
    const run = await s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
    })
    const out = await s.pipeline.handle(
      QUEUES.discover,
      { runId: run.id, unit: 'l:nowhere' },
      { retryCount: 0, retryLimit: 0 },
    )
    expect(out).toBe('unknown_cell')
  })

  test('unknown sources are refused at start; a misconfigured row fails the build', async () => {
    const s = setup({ fetch: web(), areas, registry })
    await expect(
      s.pipeline.startRun({
        areaId: 'hcmc-district-7',
        source: 'nope',
        trigger: 'cli',
        dryRun: true,
      }),
    ).rejects.toMatchObject({
      code: 'unknown_source',
    })
    const bad = registry.map((d) =>
      d.id === 'toplist' ? { ...d, granularity: 'cell' as const } : d,
    )
    expect(() => setup({ fetch: web(), areas, registry: bad })).toThrow(/granularity/)
  })

  test('grid cells at sea are never claimed: a cell source over open water has nothing to do', async () => {
    const sea = Area.parse({
      id: 'sea',
      name: 'Sea',
      bbox: { south: 13.5, west: 110.2, north: 13.8, east: 110.5 },
      cellSizeKm: 10,
      seeds: [],
    })
    const f = fakeFetch(() => new Response('', { status: 500 }))
    const s = setup({ fetch: f, areas: [sea], googlePlacesApiKey: 'k' })
    const run = await s.pipeline.startRun({
      areaId: 'sea',
      source: 'google_places',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(f.calls).toHaveLength(0)
    expect(s.run(run.id)).toMatchObject({ status: 'succeeded', reasons: { outside_vietnam: 1 } })
    expect(s.cells.cells.size).toBe(0)
  })

  test('a cell source claims each grid cell once and finishes it', async () => {
    const f = fakeFetch((url) =>
      url.includes(':searchText')
        ? new Response('{"places":[]}', { headers: { 'content-type': 'application/json' } })
        : robots404(),
    )
    const s = setup({ fetch: f, googlePlacesApiKey: 'k' })
    await s.pipeline.startRun({
      areaId: testArea.id,
      source: 'google_places',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const states = [...s.cells.cells.values()]
    expect(states.length).toBeGreaterThan(0)
    expect(states.every((c) => c.status === 'done' && c.cellKey.startsWith('g5:'))).toBe(true)
  })
})
