import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { getCoverageReport, ingestCandidate, listCrawlChanges } from '@scm/core'
import { getCrawlRun } from '@scm/core/crawler'
import { type FetchLike } from '@scm/crawler'
import { main } from '../src/cli'
import { coverageMain, openDatabaseUrl } from '../src/coverage-cli'
import { loadEnv } from '../src/env'
import { runUntilFinished } from '../src/run'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import { pgChangeTracker } from '../src/store'

/*
 * ADR 0036 through the worker on PGlite: a re-crawl that finds new opening hours records change
 * events and adapts the pages' schedule; the coverage refresh job; the coverage CLI and the
 * crawl CLI's --coverage. Recorded fixtures, no network.
 */

const fixture = (path: string) =>
  readFileSync(new URL(`../../../packages/crawler/test/fixtures/${path}`, import.meta.url), 'utf8')
const listing = fixture('sites/tgtt-listing-hcm.html').replace(
  /<ul class="pagination[\s\S]*?<\/ul>/,
  '',
)
const detailWith = (hours: string) =>
  fixture('sites/tgtt-detail-binh-duong.html')
    .replace(/2 &#272;\. D7,[^<]*/, '12 Nguyen Van Linh, Qu&#7853;n 7, TP.HCM')
    .replace('6h - 23h', hours)

/** thegioithethao from fixtures; the detail page's opening hours are `state.hours`. */
function fakeWeb(state: { hours: string }) {
  const fetch: FetchLike = async (url) => {
    const u = new URL(url)
    if (u.pathname === '/robots.txt') return new Response('', { status: 404 })
    if (u.hostname === 'thegioithethao.vn') {
      const body = u.pathname === '/san-the-thao' ? listing : detailWith(state.hours)
      return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    return new Response('', { status: 404 })
  }
  return fetch
}

const runtimes: Runtime[] = []
afterEach(async () => {
  for (const rt of runtimes.splice(0)) await rt.stop()
})
const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

async function start(fetch: FetchLike, now?: () => Date): Promise<Runtime> {
  const rt = await createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory' }), {
    fetch,
    blobs: memoryContentStore(),
    limits: { finalizeEverySeconds: 1 },
    pollingIntervalSeconds: 1,
    now,
  })
  runtimes.push(rt)
  return rt
}

const rowsOf = <T>(r: unknown) => (r as { rows: T[] }).rows

describe('re-crawl change detection', () => {
  test('new hours on a due page: events, a higher priority, a shorter interval', async () => {
    const web = { hours: '6h - 23h' }
    const rt = await start(fakeWeb(web))
    const crawl = async () => {
      const run = await rt.pipeline.startRun({
        areaId: 'hcmc-district-7',
        source: 'thegioithethao',
        trigger: 'cli',
        dryRun: true,
        force: true,
      })
      return runUntilFinished(rt, run.id, { timeoutMs: 120_000 })
    }
    const first = await crawl()
    expect(first.status).toBe('succeeded')
    expect(first.candidates).toBeGreaterThan(0)
    // The first read is a baseline: no events, nothing adapted.
    expect((await listCrawlChanges(rt.db, { limit: 50 })).items).toEqual([])
    const before = rowsOf<{ priority: number; recrawl_hours: number | null }>(
      await rt.db.execute(
        "select priority, recrawl_hours from crawl_frontier where source_id = 'thegioithethao' order by id",
      ),
    )
    expect(before.length).toBe(first.candidates)
    expect(before.every((r) => r.recrawl_hours === null)).toBe(true)

    // The pages are due again and the venue now closes an hour earlier.
    await rt.db.execute("update crawl_frontier set due_at = now() - interval '1 minute'")
    web.hours = '6h - 22h'
    const second = await crawl()
    expect(second.status).toBe('succeeded')
    expect(second.outcomes.hours_changed).toBe(first.candidates)
    const events = await listCrawlChanges(rt.db, { sourceId: 'thegioithethao', limit: 50 })
    expect(events.items).toHaveLength(first.candidates)
    expect(events.items[0]).toMatchObject({
      kind: 'hours_changed',
      before: [[{ days: [0, 1, 2, 3, 4, 5, 6], open: '06:00', close: '23:00' }]],
      after: [[{ days: [0, 1, 2, 3, 4, 5, 6], open: '06:00', close: '22:00' }]],
      areaId: 'hcmc-district-7',
    })
    const after = rowsOf<{ priority: number; recrawl_hours: number; change_count: number }>(
      await rt.db.execute(
        "select priority, recrawl_hours, change_count from crawl_frontier where source_id = 'thegioithethao' order by id",
      ),
    )
    for (const [i, r] of after.entries()) {
      expect(r.change_count).toBe(1)
      expect(r.priority).toBe(Math.min(100, before[i]!.priority + 10))
      expect(r.recrawl_hours).toBeLessThan(30 * 24)
    }

    // Unchanged on the next visit: the interval backs off, no new events.
    await rt.db.execute("update crawl_frontier set due_at = now() - interval '1 minute'")
    const third = await crawl()
    expect(third.outcomes.hours_changed ?? 0).toBe(0)
    const backedOff = rowsOf<{ recrawl_hours: number; unchanged_streak: number }>(
      await rt.db.execute(
        "select recrawl_hours, unchanged_streak from crawl_frontier where source_id = 'thegioithethao' order by id",
      ),
    )
    for (const [i, r] of backedOff.entries()) {
      expect(r.unchanged_streak).toBe(1)
      expect(r.recrawl_hours).toBeGreaterThan(after[i]!.recrawl_hours)
    }
    expect((await getCrawlRun(rt.db, third.id))!.status).toBe('succeeded')
  })

  test('the Postgres tracker reports the core counts only', async () => {
    const rt = await start(fakeWeb({ hours: '6h - 23h' }))
    const run = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'thegioithethao',
      trigger: 'cli',
      dryRun: true,
    })
    const r = await pgChangeTracker(rt.db).record({
      runId: run.id,
      sourceId: 'thegioithethao',
      areaId: 'hcmc-district-7',
      unitKey: null,
      frontierId: null,
      snapshotSha256: 'a'.repeat(64),
      observedAt: new Date().toISOString(),
      candidates: [],
    })
    expect(r).toEqual({ compared: 0, firstSeen: 0, events: 0, byKind: {} })
    await runUntilFinished(rt, run.id, { timeoutMs: 120_000 })
  })
})

describe('coverage job and CLIs', () => {
  test('the refresh job builds the projection the report reads', async () => {
    const rt = await start(fakeWeb({ hours: '6h - 23h' }))
    const now = new Date('2026-12-08T01:00:00Z')
    await ingestCandidate(
      rt.db,
      { kind: 'service', id: 'test' },
      {
        source: 'directory_site',
        sourceRef: 'https://www.thegioithethao.vn/san-a-f-12345',
        fetchedAt: now.toISOString(),
        observations: [
          ['name', 'San A'],
          ['address', '12 Nguyen Van Linh, Quan 7, TP.HCM'],
          ['phone', '+84900100001'],
        ].map(([field, value]) => ({
          field,
          value,
          source: 'directory_site',
          sourceRef: 'https://www.thegioithethao.vn/san-a-f-12345',
          observedAt: now.toISOString(),
          fetchedAt: now.toISOString(),
          evidenceKey: null,
          extractor: 'test',
          extractorConfidence: 0.9,
        })),
      },
      { now },
    )
    expect(await rt.scheduler.execute('crawl_coverage_refresh')).toMatchObject({
      status: 'succeeded',
      result: { venues: 1, written: 1, batches: 1 },
    })
    const r = await getCoverageReport(rt.db)
    expect(r.totals).toMatchObject({ venues: 1, withPhone: 1, placedByAddress: 1 })
    expect(r.sources).toEqual([expect.objectContaining({ sourceLabel: 'thegioithethao' })])
    expect(r.provinces).toEqual([expect.objectContaining({ provinceId: 'ho-chi-minh-city' })])
  })

  test('coverage CLI: usage errors, refresh, table, province, JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'coverage-cli-'))
    dirs.push(dir)
    const url = `pglite://${dir}`
    const run = async (argv: string[], env: Record<string, string> = { DATABASE_URL: url }) => {
      const out: string[] = []
      const err: string[] = []
      const code = await coverageMain(argv, env, {
        out: (s) => void out.push(s),
        err: (s) => void err.push(s),
      })
      return { code, out: out.join(''), err: err.join('') }
    }
    expect((await run(['--nope'])).code).toBe(2)
    expect((await run(['--province', 'Bad Id'])).code).toBe(2)
    expect((await run([], {})).err).toMatch(/database_not_configured/)
    expect((await run(['--help'])).out).toMatch(/Usage: coverage/)

    const empty = await run([])
    expect(empty.code).toBe(0)
    expect(empty.out).toMatch(/as of never/)

    const { db, close } = await openDatabaseUrl(url)
    const now = new Date()
    const seed = (ref: string, address: string) =>
      ingestCandidate(
        db,
        { kind: 'service', id: 'test' },
        {
          source: 'osm',
          sourceRef: ref,
          fetchedAt: now.toISOString(),
          observations: [
            ['name', `Pitch ${ref}`],
            ['address', address],
          ].map(([field, value]) => ({
            field,
            value,
            source: 'osm',
            sourceRef: ref,
            observedAt: now.toISOString(),
            fetchedAt: now.toISOString(),
            evidenceKey: null,
            extractor: 'test',
            extractorConfidence: 0.9,
          })),
        },
        { now },
      )
    await seed('node/1', '5 Kim Ma, Ba Dinh, Ha Noi')
    await seed('node/2', '12 Nguyen Van Linh, Quan 7, TP.HCM')
    await close()

    const refreshed = await run(['--refresh'])
    expect(refreshed.code).toBe(0)
    expect(refreshed.err).toMatch(/"event":"coverage_refreshed".*"venues":2/)
    expect(refreshed.out).toMatch(/^coverage: vietnam/)
    expect(refreshed.out).toMatch(/^osm\s+2\s/m)
    expect(refreshed.out).toMatch(/^province\s/m)
    expect(refreshed.out).toMatch(/placed: 2\/2 \(address 2, pin 0\)/)

    const one = await run(['--province', 'ha-noi', '--json'])
    const report = JSON.parse(one.out) as { provinceId: string; totals: { venues: number } }
    expect(report).toMatchObject({ provinceId: 'ha-noi', totals: { venues: 1 } })
  })

  test('crawl --dry-run --coverage prints the coverage of the merged venues', async () => {
    const err: string[] = []
    const code = await main(
      ['--area', 'hcmc-district-7', '--source', 'thegioithethao', '--dry-run', '--coverage'],
      {},
      { out: () => {}, err: (s) => void err.push(s) },
      { fetch: fakeWeb({ hours: '6h - 23h' }) },
    )
    expect(code).toBe(0)
    const text = err.join('')
    expect(text).toMatch(/^coverage: vietnam {2}as of \d{4}-/m)
    expect(text).toMatch(/^thegioithethao\s+\d+/m)
  })

  test('crawl --dry-run --verify --judge --verify-dump: verdicts, a not_configured judge, a dump', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-dump-'))
    try {
      const out: string[] = []
      const dump = join(dir, 'evidence.jsonl')
      const code = await main(
        [
          '--area',
          'hcmc-district-7',
          '--source',
          'thegioithethao',
          '--dry-run',
          '--verify',
          '--judge',
          '--verify-dump',
          dump,
        ],
        {},
        { out: (s) => void out.push(s), err: () => {} },
        { fetch: fakeWeb({ hours: '6h - 23h' }) },
      )
      expect(code).toBe(0)
      const report = JSON.parse(out[0]!) as {
        verdicts: { field: string; verdict: string; facts: number }[]
        judge: { status: string; errorCode: string }
        dumped: number
      }
      expect(report.judge).toMatchObject({
        status: 'not_configured',
        errorCode: 'llm_not_configured',
      })
      expect(report.verdicts.find((v) => v.field === 'existence')).toMatchObject({
        verdict: 'single_source',
      })
      expect(report.dumped).toBeGreaterThan(0)
      const lines = readFileSync(dump, 'utf8').trim().split('\n')
      expect(lines).toHaveLength(report.dumped)
      const first = JSON.parse(lines[0]!) as {
        verdicts: unknown[]
        texts: { text: string | null }[]
      }
      expect(first.verdicts.length).toBeGreaterThan(0)
      expect(first.texts.some((t) => t.text && t.text.length > 0)).toBe(true)

      const err: string[] = []
      const refused = await main(
        ['--area', 'hcmc-district-7', '--source', 'thegioithethao', '--verify'],
        { DATABASE_URL: 'pglite://memory' },
        { out: () => {}, err: (s) => void err.push(s) },
      )
      expect(err.join('')).toMatch(/--verify, --verify-dump and --judge need --dry-run/)
      expect(refused).toBe(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
