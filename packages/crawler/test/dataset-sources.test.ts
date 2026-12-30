import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { memoryCellStore } from '../src/cells'
import { DEFAULT_LIMITS } from '../src/config'
import { rulesExtractor } from '../src/extract/rules'
import { memoryFrontier } from '../src/frontier'
import { createPipeline } from '../src/pipeline'
import { loadRegistryConfig, type SourceDefinition } from '../src/registry'
import { dryRunSink, memoryIngestSink } from '../src/sink'
import {
  buildSources,
  osmExtractProviderFor,
  overtureProviderFor,
  type DatasetsConfig,
  type SourceAdapter,
  type SourcesConfig,
} from '../src/sources'
import { memoryBlobStore, memoryCrawlStore } from '../src/store'
import {
  cdxLine,
  CRAWL,
  gz,
  headerOf,
  rangeResponse,
  record,
  tempDir,
  WARC_FILE,
  warcRecord,
  zipnum,
} from './commoncrawl-helpers'
import { fakeFetch, fixture, stored, testHttp } from './helpers'
import { area, memoryQueue } from './pipeline-harness'

/*
 * The dataset sources in the registry wiring (buildSources) and the pipeline hooks they use:
 * discovery stats in the run's reasons, the run id and dry-run flag in the discover context,
 * and follow-ups after extraction.
 */

const DATA = 'https://data.commoncrawl.org'
const rows = loadRegistryConfig().sources
const webPage: SourcesConfig['webPage'] = {
  respectRobots: true,
  robotsAgent: 'test-crawler',
  maxImagesPerPage: 2,
  maxImageBytes: 100_000,
}

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await tempDir())
})
afterEach(() => cleanup())

const datasets = (over: Partial<DatasetsConfig> = {}): DatasetsConfig => ({
  cacheDir: dir,
  fetch: fakeFetch(() => new Response('', { status: 404 })),
  userAgent: 'test-crawler/1.0',
  areas: [area],
  sleep: async () => {},
  ...over,
})

describe('buildSources: dataset rows', () => {
  test('without a cache directory both are present but not configured', () => {
    const s = buildSources({ googlePlacesApiKey: undefined, webPage, registry: rows })
    expect(s.osm_extract!.availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(s.commoncrawl!.availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(s.osm_extract!.kind).toBe('osm')
    expect(s.commoncrawl!.kind).toBe('web_page')
  })

  test('with one, both are on; a switched-off row stays off', () => {
    const s = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry: rows,
      datasets: datasets(),
    })
    expect(s.osm_extract!.availability()).toEqual({ enabled: true })
    expect(s.commoncrawl!.availability()).toEqual({ enabled: true })
    const off = rows.map((r) => (r.id === 'commoncrawl' ? { ...r, enabled: false } : r))
    const t = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry: off,
      datasets: datasets(),
    })
    expect(t.commoncrawl!.availability()).toEqual({ enabled: false, code: 'source_disabled' })
  })

  test('a row whose granularity does not match its adapter is a configuration error', () => {
    const bad = rows.map((r) =>
      r.id === 'osm_extract' ? { ...r, granularity: 'cell' as const } : r,
    )
    expect(() =>
      buildSources({ googlePlacesApiKey: undefined, webPage, registry: bad, datasets: datasets() }),
    ).toThrow(/osm_extract: granularity cell/)
  })

  test('the extract source reconciles with the ledger it is given (no commit on dry runs)', async () => {
    // A cached, already parsed extract: the provider reads it without the network.
    const md5 = 'a'.repeat(32)
    const cache = join(dir, 'osm_extract')
    await mkdir(cache, { recursive: true })
    await writeFile(join(cache, 'vietnam-261207.osm.pbf'), 'x')
    const at = new Date().toISOString()
    await writeFile(
      join(cache, 'extract.json'),
      JSON.stringify({
        file: 'vietnam-261207.osm.pbf',
        md5,
        bytes: 1,
        sourceUrl: 'https://download.geofabrik.de/asia/vietnam-261207.osm.pbf',
        downloadedAt: at,
        checkedAt: at,
      }),
    )
    await writeFile(
      join(cache, `venues-${md5}.json`),
      JSON.stringify({
        format: 'osm-extract-venues-v3',
        version: '2026-12-07T21:21:35Z',
        md5,
        sourceUrl: 'https://download.geofabrik.de/asia/vietnam-261207.osm.pbf',
        bytes: 1,
        downloadedAt: at,
        header: {
          replicationTimestamp: '2026-12-07T21:21:35Z',
          sequence: 4993,
          bbox: null,
          writingProgram: 'test',
        },
        parse: {},
        cluster: {},
        venues: [],
      }),
    )
    const calls: { areaId: string; commit: boolean; runId: string }[] = []
    const s = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry: rows,
      datasets: datasets({
        ledger: {
          reconcile: async (input) => {
            calls.push(input)
            return { firstSeen: [], seenAgain: [], notSeen: [], unchanged: 0, stale: false }
          },
        },
      }),
    })
    const http = testHttp(fakeFetch(() => new Response('', { status: 404 })))
    const base = { http, area, cell: null, keywords: [], now: () => new Date(at) }
    const r = await s.osm_extract!.discover({ ...base, runId: 'run-1', dryRun: true })
    await s.osm_extract!.discover({ ...base, runId: 'run-2' })
    expect(r.documents).toHaveLength(1)
    expect(calls.map((c) => [c.areaId, c.runId, c.commit])).toEqual([
      [area.id, 'run-1', false],
      [area.id, 'run-2', true],
    ])
  })

  test('one extract provider per datasets config and row', () => {
    const def = rows.find((r) => r.id === 'osm_extract')!
    const ds = datasets()
    const p = osmExtractProviderFor(def, ds)
    expect(p).not.toBeNull()
    expect(osmExtractProviderFor(def, ds)).toBe(p)
    expect(osmExtractProviderFor({ ...def, id: 'osm_extract_two' }, ds)).not.toBe(p)
    expect(osmExtractProviderFor(def, datasets())).not.toBe(p)
    expect(osmExtractProviderFor(def, datasets({ cacheDir: null }))).toBeNull()
    expect(osmExtractProviderFor({ ...def, baseUrl: null }, ds)).toBeNull()
  })

  test('overture needs its own row and the outlines of the extract row', () => {
    const def = rows.find((r) => r.id === 'overture')!
    const ds = datasets()
    const p = overtureProviderFor(def, ds, rows)
    expect(p).not.toBeNull()
    expect(overtureProviderFor(def, ds, rows)).toBe(p)
    expect(overtureProviderFor(def, datasets({ cacheDir: null }), rows)).toBeNull()
    expect(
      overtureProviderFor(
        def,
        datasets(),
        rows.filter((r) => r.adapter !== 'osm_extract'),
      ),
    ).toBeNull()
    const s = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry: rows,
      datasets: datasets(),
    })
    expect(s.overture!.availability()).toEqual({ enabled: false, code: 'source_disabled' })
  })

  test('an archived page of a directory site is read by that site parser', () => {
    const s = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry: rows,
      datasets: datasets({ blockedHosts: ['blocked.example'] }),
    })
    const page = (url: string) =>
      stored({
        source: 'web_page',
        sourceRef: url,
        url,
        kind: 'html',
        contentType: 'text/html',
        bytes: new TextEncoder().encode(fixture('sites/datsan247-listing.html')),
        httpStatus: 200,
        fetchedAt: '2026-12-08T00:00:00.000Z',
        publishedAt: null,
      })
    const listing = page('https://datsan247.com/danh-sach-san-bai/1')
    const viaArchive = s.commoncrawl!.map(listing)
    expect(viaArchive).not.toBeNull()
    expect(viaArchive).toEqual(s.datsan247!.map(listing))
    // Pages routed to the generic web source, or not routed at all, go to the extractor.
    expect(s.commoncrawl!.map(page('https://some-venue.example.vn/san-bong'))).toBeNull()
    expect(s.commoncrawl!.map(page('https://blocked.example/a'))).toBeNull()
    // A directory's other pages are not venue pages: no parser either.
    expect(s.commoncrawl!.map(page('https://datsan247.com/about'))).toBeNull()
  })
})

describe('pipeline hooks', () => {
  function pipelineWith(
    sources: Record<string, SourceAdapter>,
    fetchFn = fakeFetch(() => new Response('', { status: 404 })),
  ) {
    let t = Date.parse('2026-12-08T08:00:00.000Z')
    const now = () => new Date(t)
    const store = memoryCrawlStore()
    const q = memoryQueue()
    const frontier = memoryFrontier()
    const sink = memoryIngestSink()
    const pipeline = createPipeline({
      store,
      blobs: memoryBlobStore(),
      cells: memoryCellStore(),
      frontier,
      enqueuer: q.enqueuer,
      sources,
      extractor: rulesExtractor(),
      sink,
      dryRunSink: dryRunSink(),
      areas: [area],
      keywords: {},
      httpFor: (runId) => testHttp(fetchFn, {}, () => store.reservePage(runId)),
      limits: DEFAULT_LIMITS,
      now,
    })
    return {
      pipeline,
      store,
      frontier,
      sink,
      drain: () => q.drain(pipeline, () => (t += 1_000)),
    }
  }

  test('discovery stats land in the run reasons; the context carries run id and dry run', async () => {
    const seen: { runId?: string; dryRun?: boolean }[] = []
    const spy: SourceAdapter = {
      id: 'spy',
      kind: 'web_page',
      granularity: 'area',
      availability: () => ({ enabled: true }),
      async discover(ctx) {
        seen.push({ runId: ctx.runId, dryRun: ctx.dryRun })
        return { refs: [], documents: [], skipped: ['spy_dropped'], stats: { spy_pages: 3 } }
      },
      fetch: () => Promise.reject(new Error('unused')),
      map: () => null,
    }
    const h = pipelineWith({ spy })
    const run = await h.pipeline.startRun({
      areaId: area.id,
      source: 'spy',
      trigger: 'cli',
      dryRun: true,
    })
    await h.drain()
    expect(seen).toEqual([{ runId: run.id, dryRun: true }])
    const done = h.store.runs.get(run.id)!
    expect(done.reasons).toMatchObject({ spy_pages: 3, spy_dropped: 1 })
    // Stats are counters, not dropped items.
    expect(done.counters.skipped).toBe(1)
  })

  async function commonCrawlRun(trust: 'trusted' | 'probation') {
    const pageUrl = 'https://santanphong.example.vn/san-bong-tan-phong'
    const html = fixture('rules/rules-jsonld.html')
    const warc = gz(warcRecord({ url: pageUrl, body: html }))
    const warcFile = new Uint8Array([...new Uint8Array(50), ...warc])
    const captures = [
      cdxLine(record(pageUrl, { offset: 50, length: warc.length })),
      cdxLine(record('https://santanphong.example.vn/about')),
    ]
    const idx = zipnum([[cdxLine(record('https://a.uk/x'))], captures])
    const f = fakeFetch((url, init) => {
      if (url === `${DATA}/cc-index/collections/${CRAWL}/indexes/cluster.idx`)
        return new Response(idx.clusterIdx)
      if (url === `${DATA}/cc-index/collections/${CRAWL}/indexes/cdx-00000.gz`)
        return rangeResponse(idx.cdx, headerOf(init, 'range'))
      if (url === `${DATA}/${WARC_FILE}`) return rangeResponse(warcFile, headerOf(init, 'range'))
      // The live page (a newer number), for the refetch the archived one offers.
      if (url === pageUrl) {
        return new Response(html.replace('0900 100 002', '0900 100 003'), {
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response('', { status: 404 })
    })
    const registry: SourceDefinition[] = rows.map((r) =>
      r.id === 'commoncrawl'
        ? { ...r, trust, settings: { ...r.settings, crawls: [CRAWL], hosts: [] } }
        : r,
    )
    const sources = buildSources({
      googlePlacesApiKey: undefined,
      webPage,
      registry,
      datasets: datasets({ fetch: f }),
    })
    const h = pipelineWith(sources, f)
    const run = await h.pipeline.startRun({
      areaId: area.id,
      source: 'commoncrawl',
      trigger: 'cli',
      dryRun: false,
    })
    await h.drain()
    return { h, f, run, pageUrl }
  }

  test('Common Crawl end to end: index, archived page, candidate, live URL to the frontier', async () => {
    const { h, f, run, pageUrl } = await commonCrawlRun('trusted')
    const done = h.store.runs.get(run.id)!
    expect(done.reasons).toMatchObject({ cc_index_pages: 2, cc_captures_matched: 1 })
    expect(h.sink.received.map((c) => c.sourceRef)).toEqual([pageUrl, pageUrl])
    const live = [...h.frontier.entries.values()].find((e) => e.url === pageUrl)
    expect(live).toMatchObject({
      sourceId: 'web_page',
      originSourceId: 'commoncrawl',
      priority: 55,
    })
    // Both the archived page and its live refetch are the archive's find (ADR 0048).
    const origins = new Set(h.sink.received.flatMap((c) => c.observations.map((o) => o.origin)))
    expect(origins).toEqual(new Set(['commoncrawl']))
    // The capture was read once, by range, and the run's index reads cost no pages.
    expect(f.calls.filter((c) => c.url.endsWith('.warc.gz'))).toHaveLength(1)
  })

  test('Common Crawl on probation: candidates keep their origin, no live refetch is offered', async () => {
    const { h, pageUrl } = await commonCrawlRun('probation')
    expect(h.sink.received.map((c) => c.sourceRef)).toEqual([pageUrl])
    expect(h.sink.received[0]!.observations.every((o) => o.origin === 'commoncrawl')).toBe(true)
    expect([...h.frontier.entries.values()].some((e) => e.sourceId === 'web_page')).toBe(false)
  })
})
