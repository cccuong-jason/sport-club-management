import { describe, expect, test } from 'vitest'
import { loadRegistryConfig, SourceDefinition } from '@scm/crawler'
import { areaList, sourceList, table, totals, type Report } from '../src/cli'
import { endpointOf, hostIntervals, wireRegistry } from '../src/registry'

const def = (over: Record<string, unknown>) =>
  SourceDefinition.parse({
    id: 'site_a',
    adapter: 'directory',
    candidateSource: 'directory_site',
    baseUrl: 'https://www.site-a.vn',
    rateLimitMs: 4000,
    settings: { parser: 'thegioithethao' },
    ...over,
  })

const webPage = { respectRobots: true, robotsAgent: 'x', maxImagesPerPage: 0, maxImageBytes: 1 }

describe('registry wiring', () => {
  test('endpointOf prefers a set env variable, else the base URL', () => {
    const d = { baseUrl: 'https://a.vn', settings: { baseUrlEnv: 'SEARXNG_URL' } }
    expect(endpointOf(d, { SEARXNG_URL: 'https://search.example.org' })).toBe(
      'https://search.example.org',
    )
    expect(endpointOf(d, { SEARXNG_URL: '' })).toBe('https://a.vn')
    expect(endpointOf({ baseUrl: null, settings: { baseUrlEnv: 'X' } }, {})).toBeNull()
    expect(endpointOf({ baseUrl: null, settings: { baseUrlEnv: 7 } }, { 7: 'x' })).toBeNull()
  })

  test('host intervals: the row rate on its host with and without www, the slower wins', () => {
    const rows = [
      def({}),
      def({ id: 'site_b', baseUrl: 'https://site-a.vn/other', rateLimitMs: 9000 }),
      def({ id: 'fast', baseUrl: 'https://fast.vn', rateLimitMs: 500 }),
      def({ id: 'web_x', adapter: 'web_page', candidateSource: 'web_page', baseUrl: null }),
      def({
        id: 'search',
        adapter: 'web_search',
        candidateSource: 'web_page',
        baseUrl: null,
        rateLimitMs: 3000,
        settings: { baseUrlEnv: 'SEARXNG_URL' },
      }),
    ]
    const h = hostIntervals(rows, { SEARXNG_URL: 'http://localhost:8888' }, { default: 2000 })
    expect(h).toEqual({
      default: 2000,
      'site-a.vn': 9000,
      'www.site-a.vn': 9000,
      'fast.vn': 500,
      'www.fast.vn': 500,
      localhost: 3000,
      'www.localhost': 3000,
    })
  })

  test('a malformed endpoint from the environment is skipped, not thrown', () => {
    const row = def({
      id: 'search',
      adapter: 'web_search',
      candidateSource: 'web_page',
      baseUrl: null,
      settings: { baseUrlEnv: 'SEARXNG_URL' },
    })
    expect(hostIntervals([row], { SEARXNG_URL: 'not a url' }, {})).toEqual({})
  })

  test('the shipped registry wires every row; unknown ids get the defaults', () => {
    const rows = loadRegistryConfig().sources
    const w = wireRegistry(rows, { googlePlacesApiKey: undefined, webPage, env: {} })
    for (const r of rows) expect(w.sources[r.id]?.id).toBe(r.id)
    expect(w.recrawlDays('toplist')).toBe(rows.find((r) => r.id === 'toplist')!.recrawlDays)
    expect(w.recrawlDays('nope')).toBe(30)
    expect(w.sourceIntervalMs('duckduckgo')).toBe(20_000)
    expect(w.sourceIntervalMs('nope')).toBe(2000)
    expect(w.hostIntervalsMs['html.duckduckgo.com']).toBe(20_000)
    expect(w.hostIntervalsMs['overpass-api.de']).toBe(10_000)
    expect(w.route('https://www.facebook.com/sanbong')).toEqual({ skip: 'blocked_host' })
    expect(w.route('https://thegioithethao.vn/san-abc-f-ABCDE')).toEqual({
      sourceId: 'thegioithethao',
    })
  })

  test('a row switched off in the database is unavailable with source_disabled', () => {
    const rows = loadRegistryConfig().sources.map((r) =>
      r.id === 'toplist' ? { ...r, enabled: false } : r,
    )
    const w = wireRegistry(rows, { googlePlacesApiKey: undefined, webPage, env: {} })
    expect(w.sources.toplist!.availability()).toEqual({ enabled: false, code: 'source_disabled' })
    // Still routed to it: the pipeline then skips with source_disabled, so the generic web
    // fetcher never reads a site an operator switched off.
    expect(w.route('https://toplist.vn/top-list/san-bong-1.htm')).toEqual({ sourceId: 'toplist' })
  })
})

describe('crawl CLI helpers', () => {
  test.each([
    [{ source: 'osm' }, ['osm']],
    [{ sources: 'osm,duckduckgo' }, ['osm', 'duckduckgo']],
    [{ sources: ' osm , osm,toplist,' }, ['osm', 'toplist']],
  ])('sourceList(%j)', (args, expected) => {
    expect(sourceList(args)).toEqual(expected)
  })

  test.each([
    [{}, '--sources is required'],
    [{ sources: ' , ' }, '--sources is required'],
    [{ source: 'osm', sources: 'osm' }, 'not both'],
    [{ sources: 'osm,Bad-Id' }, 'not a source id'],
  ])('sourceList(%j) refuses', (args, message) => {
    expect(() => sourceList(args)).toThrow(message)
  })

  test('areaList: ids in order, de-duplicated; "provinces" expands to provinces and cities', () => {
    const areas = [
      { id: 'p1', kind: 'province' },
      { id: 'c1', kind: 'city' },
      { id: 'd1', kind: 'district' },
    ]
    expect(areaList('d1, p1,d1', areas)).toEqual(['d1', 'p1'])
    expect(areaList('provinces', areas)).toEqual(['p1', 'c1'])
    expect(areaList('c1,provinces', areas)).toEqual(['c1', 'p1'])
    expect(() => areaList(' , ', areas)).toThrow('--area is required')
  })

  const run = (source: string, over: Record<string, unknown> = {}) =>
    ({
      runId: `r-${source}`,
      area: 'a1',
      source,
      kind: 'osm',
      dryRun: true,
      status: 'succeeded',
      stopReason: null,
      discovered: 1,
      pagesFetched: 2,
      snapshots: 2,
      extracted: 2,
      candidates: 3,
      emitted: 3,
      skipped: 1,
      errors: 0,
      outcomes: { dry_run: 3 },
      droppedByReason: { unnamed: 1 },
      llm: { calls: 0, inputTokens: 0, outputTokens: 0 },
      ...over,
    }) as Report['runs'][number]

  test('totals add runs up, merge counts only on dry runs', () => {
    const runs = [
      run('osm', { merge: { created: 3, merged: 0, ambiguous: 0, outcomes: { created: 3 } } }),
      run('toplist', {
        droppedByReason: { unnamed: 2, outside_vietnam: 1 },
        merge: { created: 1, merged: 1, ambiguous: 1, outcomes: { created: 1, matched: 1 } },
      }),
    ]
    expect(totals(runs, true)).toEqual({
      fetched: 4,
      candidates: 6,
      emitted: 6,
      errors: 0,
      droppedByReason: { unnamed: 3, outside_vietnam: 1 },
      merge: { created: 4, merged: 1, ambiguous: 1, outcomes: { created: 4, matched: 1 } },
    })
    const real = totals([run('osm')], false)
    expect(real).not.toHaveProperty('merge')
    expect(totals([run('osm')], true).merge).toEqual({
      created: 0,
      merged: 0,
      ambiguous: 0,
      outcomes: {},
    })
  })

  test('the table has a row per run, per source not started, and the total', () => {
    const runs = [
      run('osm', { merge: { created: 3, merged: 0, ambiguous: 0, outcomes: {} } }),
      run('duckduckgo', {
        status: 'failed',
        stopReason: 'search_challenged',
        droppedByReason: {},
        merge: { created: 0, merged: 0, ambiguous: 0, outcomes: {} },
      }),
    ]
    const report: Report = {
      area: 'a1',
      dryRun: true,
      runs,
      notStarted: { searxng: 'source_not_configured' },
      totals: totals(runs, true),
    }
    const lines = table(report).split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[0]).toMatch(/^source\s+status\s+fetched\s+candidates\s+merged\s+dropped$/)
    expect(lines[1]).toMatch(/^osm\s+succeeded\s+2\s+3\s+0\s+unnamed=1$/)
    expect(lines[2]).toMatch(/^duckduckgo\s+failed\(search_challenged\)\s+2\s+3\s+0\s+-$/)
    expect(lines[3]).toMatch(/^searxng\s+not_started\(source_not_configured\)\s+-/)
    expect(lines[4]).toMatch(/^total\s+4\s+6\s+0\s+unnamed=1$/)
    const real: Report = { ...report, dryRun: false, runs: [run('osm')], notStarted: {} }
    real.totals = totals(real.runs, false)
    expect(table(real).split('\n')[1]).toMatch(/^osm\s+succeeded\s+2\s+3\s+-\s+unnamed=1$/)
  })

  test('runs of several areas are labelled area/source', () => {
    const runs = [run('osm_extract', { area: 'p1' }), run('osm_extract', { area: 'p2' })]
    const report: Report = {
      area: 'p1,p2',
      dryRun: false,
      runs,
      notStarted: {},
      totals: totals(runs, false),
    }
    const lines = table(report).split('\n')
    expect(lines[1]).toMatch(/^p1\/osm_extract\s+succeeded/)
    expect(lines[2]).toMatch(/^p2\/osm_extract\s+succeeded/)
  })
})
