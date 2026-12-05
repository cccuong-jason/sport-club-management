import { mkdtemp, readFileSync, rm } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, test } from 'vitest'
import { getCrawlCell, listCrawlSources, setCrawlSourceEnabled } from '@scm/core/crawler'
import { candidateBuilder, loadRegistryConfig, type FetchLike } from '@scm/crawler'
import { main, mergeLocally, type Report } from '../src/cli'
import { loadEnv } from '../src/env'
import { runUntilFinished } from '../src/run'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import { pgCrawlStore, pgFrontier, pgSourceRegistry } from '../src/store'

/*
 * The registry, cells and frontier through the worker on PGlite: the config is copied into
 * crawl_sources at start, an operator's switch survives a restart, runs project their stats
 * onto their source, finished units are not crawled again until due, and the CLI runs
 * several sources and merges their candidates locally. Recorded fixtures, no network.
 */

const fixture = (path: string) =>
  readFileSync(new URL(`../../../packages/crawler/test/fixtures/${path}`, import.meta.url), 'utf8')

const overpassBody = fixture('overpass-district.json')
const listing = fixture('sites/tgtt-listing-hcm.html').replace(
  /<ul class="pagination[\s\S]*?<\/ul>/,
  '',
)
// A recorded detail page moved to District 7, so the area gate keeps it.
const detail = fixture('sites/tgtt-detail-binh-duong.html').replace(
  /2 &#272;\. D7,[^<]*/,
  '12 Nguyen Van Linh, Qu&#7853;n 7, TP.HCM',
)

type Call = { url: string; headers: Headers }

/** Overpass and thegioithethao from fixtures; robots.txt absent everywhere. */
function fakeWeb() {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: new Headers(init?.headers) })
    const u = new URL(url)
    if (u.pathname === '/robots.txt') return new Response('', { status: 404 })
    if (u.hostname === 'overpass-api.de') {
      return new Response(overpassBody, { headers: { 'content-type': 'application/json' } })
    }
    if (u.hostname === 'thegioithethao.vn') {
      const body = u.pathname === '/san-the-thao' ? listing : detail
      return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    return new Response('', { status: 404 })
  }
  const pages = (host: string) =>
    calls.filter((c) => new URL(c.url).hostname === host && !c.url.endsWith('/robots.txt'))
  return { fetch, calls, pages }
}

const runtimes: Runtime[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const rt of runtimes.splice(0)) await rt.stop()
  for (const d of dirs.splice(0)) await promisify(rm)(d, { recursive: true, force: true })
})

async function start(
  fetch: FetchLike,
  env: Record<string, string> = {},
  url = 'pglite://memory',
): Promise<Runtime> {
  const rt = await createRuntime(loadEnv({ DATABASE_URL: url, ...env }), {
    fetch,
    ingestFetch: async () => Response.json({ venueId: 'v1', outcome: 'created' }),
    blobs: memoryContentStore(),
    limits: { finalizeEverySeconds: 1 },
    pollingIntervalSeconds: 1,
  })
  runtimes.push(rt)
  return rt
}

const until = (rt: Runtime, id: string) =>
  runUntilFinished(rt, id, { timeoutMs: 45_000, pollMs: 100 })

describe('registry in the worker', () => {
  test('start copies config/sources.json into crawl_sources', async () => {
    const rt = await start(fakeWeb().fetch)
    const rows = await listCrawlSources(rt.db)
    expect(rows.map((r) => r.id)).toEqual(
      loadRegistryConfig()
        .sources.map((s) => s.id)
        .sort(),
    )
    expect(rt.sources.find((r) => r.id === 'thegioithethao')).toMatchObject({
      adapter: 'directory',
      baseUrl: 'https://thegioithethao.vn',
      rateLimitMs: 4000,
    })
  })

  test("an operator's switch survives a restart and turns the adapter off", async () => {
    const dir = await promisify(mkdtemp)(join(tmpdir(), 'scm-worker-'))
    dirs.push(dir)
    const url = `pglite://${dir}`
    const first = await start(fakeWeb().fetch, {}, url)
    expect(await setCrawlSourceEnabled(first.db, 'thegioithethao', false)).toBe(true)
    await first.stop()
    runtimes.splice(runtimes.indexOf(first), 1)

    const rt = await start(fakeWeb().fetch, {}, url)
    expect(rt.sources.find((r) => r.id === 'thegioithethao')!.enabled).toBe(false)
    await expect(
      rt.pipeline.startRun({
        areaId: 'hcmc-district-7',
        source: 'thegioithethao',
        trigger: 'cli',
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'source_disabled' })
  })

  test('a real run projects its stats onto its source; a dry run does not', async () => {
    const rt = await start(fakeWeb().fetch, {
      INGEST_URL: 'http://ingest.test',
      INTERNAL_SERVICE_TOKEN: 'token-not-real',
    })
    const dry = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await until(rt, dry.id)
    expect((await listCrawlSources(rt.db)).find((r) => r.id === 'osm')).toMatchObject({
      lastRunId: null,
      lastStats: {},
    })

    const real = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'api',
      dryRun: false,
      force: true,
    })
    const done = await until(rt, real.id)
    expect(done).toMatchObject({ status: 'succeeded', sourceId: 'osm' })
    expect((await listCrawlSources(rt.db)).find((r) => r.id === 'osm')).toMatchObject({
      lastRunId: real.id,
      lastStatus: 'succeeded',
      lastRunAt: done.finishedAt,
      lastStats: { discovered: 1, pagesFetched: 1, candidates: 3, emitted: 3, errors: 0 },
    })
  })

  test('the Postgres registry ignores a status a run cannot finish with', async () => {
    const rt = await start(fakeWeb().fetch)
    const reg = pgSourceRegistry(rt.db)
    const run = {
      runId: '00000000-0000-4000-8000-000000000000',
      finishedAt: new Date().toISOString(),
      stats: {},
    }
    await reg.recordRun('osm', { ...run, status: 'running' })
    expect((await reg.list()).find((r) => r.id === 'osm')!.lastStatus).toBeNull()
  })
})

describe('cells and frontier in the worker', () => {
  test('a finished unit is not crawled again until due; --force crawls it', async () => {
    const web = fakeWeb()
    const rt = await start(web.fetch)
    const first = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    expect(await until(rt, first.id)).toMatchObject({ status: 'succeeded', pagesFetched: 1 })
    expect(await getCrawlCell(rt.db, 'hcmc-district-7', 'osm', 'area')).toMatchObject({
      status: 'done',
      lastRunId: first.id,
      leaseRunId: null,
    })

    const again = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    const skipped = await until(rt, again.id)
    expect(skipped.pagesFetched).toBe(0)
    expect(skipped.reasons).toMatchObject({ units_not_due: 1 })
    expect(web.pages('overpass-api.de')).toHaveLength(1)

    const forced = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    expect(await until(rt, forced.id)).toMatchObject({ status: 'succeeded', pagesFetched: 1 })
    expect(web.pages('overpass-api.de')).toHaveLength(2)
  })

  test('directory detail pages go through crawl_frontier and are fetched once', async () => {
    const web = fakeWeb()
    const rt = await start(web.fetch)
    const run = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'thegioithethao',
      trigger: 'cli',
      dryRun: true,
    })
    const done = await until(rt, run.id)
    expect(done.status).toBe('succeeded')
    const details = web.pages('thegioithethao.vn').filter((c) => /-f-[A-Za-z0-9]{5}$/.test(c.url))
    // The listing has venues all over the merged province; District 7 keeps its own.
    expect(details.length).toBeGreaterThan(0)
    expect(done.reasons.outside_area).toBeGreaterThan(0)
    expect(done.candidates).toBe(details.length)
    expect(new Set(details.map((c) => c.url)).size).toBe(details.length)
    // Every request carries the crawler's identifying User-Agent.
    expect(
      web.calls.every((c) => /^san-chuan-crawler\//.test(c.headers.get('user-agent') ?? '')),
    ).toBe(true)

    // A forced second run re-claims the done pages only when due: none are, so none refetch.
    const again = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'thegioithethao',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    const second = await until(rt, again.id)
    expect(second.status).toBe('succeeded')
    const after = web.pages('thegioithethao.vn').filter((c) => /-f-[A-Za-z0-9]{5}$/.test(c.url))
    expect(after).toHaveLength(details.length)
    expect(second.reasons).toMatchObject({ pages_not_due: details.length })

    // The Postgres frontier refuses a URL it cannot canonicalise and keeps one row per URL.
    const f = pgFrontier(rt.db)
    const now = new Date()
    const offered = await f.offer(
      run.id,
      [
        {
          url: 'mailto:x@example.invalid',
          sourceId: 'web_page',
          originSourceId: 'web_page',
          areaId: null,
          priority: 50,
        },
        {
          url: details[0]!.url,
          sourceId: 'thegioithethao',
          originSourceId: 'thegioithethao',
          areaId: 'hcmc-district-7',
          priority: 90,
        },
      ],
      now,
      { leaseMinutes: 5, perHost: 5 },
    )
    expect(offered).toHaveLength(0)
  })
})

describe('crawl CLI with several sources', () => {
  test('runs each source in order, prints counts per source, totals and local merges', async () => {
    const web = fakeWeb()
    const out: string[] = []
    const err: string[] = []
    const code = await main(
      [
        '--area',
        'hcmc-district-7',
        '--sources',
        'osm,thegioithethao,searxng',
        '--dry-run',
        '--max-units',
        '5',
      ],
      {},
      { out: (s) => void out.push(s), err: (s) => void err.push(s) },
      { fetch: web.fetch },
    )
    // SearXNG has no URL configured: reported, and the exit code says not everything ran.
    expect(code).toBe(1)
    const text = out.join('')
    const report = JSON.parse(text) as Report
    expect(report.runs.map((r) => r.source)).toEqual(['osm', 'thegioithethao'])
    expect(report.notStarted).toEqual({ searxng: 'source_not_configured' })
    expect(report.runs.every((r) => r.status === 'succeeded')).toBe(true)
    for (const r of report.runs) {
      const m = r.merge!
      expect(m.created + m.merged + m.ambiguous).toBe(r.emitted)
    }
    const t = report.totals
    expect(t.fetched).toBe(report.runs.reduce((n, r) => n + r.pagesFetched, 0))
    expect(t.candidates).toBe(report.runs.reduce((n, r) => n + r.candidates, 0))
    expect(t.merge!.created + t.merge!.merged + t.merge!.ambiguous).toBe(t.emitted)
    const table = err.join('')
    expect(table).toMatch(/^osm\s+succeeded/m)
    expect(table).toMatch(/^thegioithethao\s+succeeded/m)
    expect(table).toMatch(/^searxng\s+not_started\(source_not_configured\)/m)
    expect(table).toMatch(/^total\s+\d+/m)
  })
})

describe('worker adapters and CLI edges', () => {
  const candidate = (ref: string, name: string) => {
    const b = candidateBuilder({
      source: 'directory_site',
      sourceRef: ref,
      fetchedAt: '2026-12-05T02:00:00.000Z',
      evidenceKey: null,
      extractor: 'test',
      observedAt: '2026-12-05T02:00:00.000Z',
    })
    b.add('name', name, { confidence: 0.5 })
    b.add('location', { lat: 10.73, lng: 106.72, accuracyM: null }, { confidence: 0.5 })
    return b.build().candidate!
  }

  test('local merge counts new venues, repeats and rejected candidates', async () => {
    const rt = await start(fakeWeb().fetch)
    const a = candidate('https://example.vn/a', 'Pitch Alpha')
    const bad = { ...candidate('https://example.vn/b', 'Pitch Beta'), observations: [] }
    const m = await mergeLocally(rt.db, [a, a, bad], new Date('2026-12-05T03:00:00Z'))
    expect(m.created).toBe(1)
    expect(m.merged).toBe(1)
    expect(m.ambiguous).toBe(0)
    expect(Object.keys(m.outcomes).find((k) => k.startsWith('rejected:'))).toBeDefined()
    expect(Object.values(m.outcomes).reduce((x, y) => x + y, 0)).toBe(3)
  })

  test('Postgres adapters: runs without a registry id, unknown runs, a valid projection', async () => {
    const rt = await start(fakeWeb().fetch)
    const store = pgCrawlStore(rt.db)
    const run = await store.createRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: false,
      maxPages: 5,
      maxLlmTokens: 0,
      deadlineAt: new Date(Date.now() + 60_000),
    } as never)
    expect(run.sourceId).toBe('osm')
    expect(await store.getRun('00000000-0000-4000-8000-000000000000')).toBeNull()
    const reg = pgSourceRegistry(rt.db)
    await reg.recordRun('osm', {
      runId: run.id,
      status: 'stopped',
      finishedAt: '2026-12-05T04:00:00.000Z',
      stats: { candidates: 0 },
    })
    expect((await reg.list()).find((r) => r.id === 'osm')).toMatchObject({
      lastRunId: run.id,
      lastStatus: 'stopped',
    })
    expect(await pgFrontier(rt.db).get('not-a-uuid')).toBeNull()
  })

  test('CLI: bad numbers are usage errors; --list-areas prints the areas', async () => {
    const out: string[] = []
    const err: string[] = []
    const io = { out: (s: string) => void out.push(s), err: (s: string) => void err.push(s) }
    expect(
      await main(
        ['--area', 'hcmc-district-7', '--sources', 'osm', '--dry-run', '--max-units', '0'],
        {},
        io,
      ),
    ).toBe(2)
    expect(err.join('')).toContain('--max-units must be a positive integer')
    expect(await main(['--list-areas', '--dry-run'], {}, io, { fetch: fakeWeb().fetch })).toBe(0)
    expect(out.join('')).toMatch(/^hcmc-district-7\t/m)
    expect(out.join('')).toMatch(/^ho-chi-minh-city\t/m)
  })
})
