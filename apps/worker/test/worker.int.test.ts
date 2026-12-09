import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test } from 'vitest'
import { rm } from 'node:fs/promises'
import {
  getCrawlRun,
  listCrawlItemEvents,
  listCrawlRuns,
  listCrawlSourceItems,
} from '@scm/core/crawler'
import { QUEUES, type FetchLike } from '@scm/crawler'
import { main, type Report } from '../src/cli'
import { loadEnv } from '../src/env'
import { bossEnqueuer, scheduleRecrawls } from '../src/queue'
import { runUntilFinished } from '../src/run'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import { EXTRACT_VENUES, seedExtractCache } from './extract-cache'

/*
 * The worker end to end on PGlite: migrations, pg-boss on the same embedded
 * database, the Postgres run log, and the OSM source replaying a recorded
 * (hand-built) Overpass answer. No network.
 */

const overpassBody = readFileSync(
  new URL('../../../packages/crawler/test/fixtures/overpass-district.json', import.meta.url),
  'utf8',
)
const overpass: FetchLike = async () =>
  new Response(overpassBody, { headers: { 'content-type': 'application/json' } })

let rt: Runtime | null = null
afterEach(async () => {
  await rt?.stop()
  rt = null
})

const start = (env: Record<string, string>, fetch: FetchLike, ingestFetch?: FetchLike) =>
  createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory', ...env }), {
    fetch,
    ingestFetch,
    blobs: memoryContentStore(),
    limits: { finalizeEverySeconds: 1 },
    pollingIntervalSeconds: 1,
  })

describe('worker on PGlite with pg-boss', () => {
  test('a dry run works the queue to the end and records counts', async () => {
    rt = await start({}, overpass)
    const run = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    const done = await runUntilFinished(rt, run.id, { timeoutMs: 45_000, pollMs: 100 })
    expect(done).toMatchObject({
      status: 'succeeded',
      jobsPending: 0,
      discovered: 1,
      pagesFetched: 1,
      snapshots: 1,
      extracted: 1,
      candidates: 3,
      emitted: 3,
      skipped: 1,
      errors: 0,
      outcomes: { dry_run: 3 },
      reasons: { unnamed: 1 },
      trigger: 'cli',
    })
    expect(rt.dryRunSink.received).toHaveLength(3)
    expect(await listCrawlRuns(rt.db, { areaId: 'hcmc-district-7' })).toHaveLength(1)
  })

  test('a real run posts candidates to the ingest endpoint with the token', async () => {
    const posted: { auth: string | null; body: unknown }[] = []
    const ingest: FetchLike = async (_url, init) => {
      posted.push({
        auth: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(String(init?.body)),
      })
      return Response.json({ venueId: `v${posted.length}`, outcome: 'created' })
    }
    rt = await start(
      { INGEST_URL: 'http://ingest.test', INTERNAL_SERVICE_TOKEN: 'token-not-real' },
      overpass,
      ingest,
    )
    const run = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'osm',
      trigger: 'api',
      dryRun: false,
    })
    const done = await runUntilFinished(rt, run.id, { timeoutMs: 45_000, pollMs: 100 })
    expect(done.status).toBe('succeeded')
    expect(done.outcomes).toEqual({ created: 3 })
    expect(posted).toHaveLength(3)
    expect(posted.every((p) => p.auth === 'Bearer token-not-real')).toBe(true)
  })

  test('one queued job per idempotency key', async () => {
    rt = await start({}, overpass)
    await rt.boss.offWork(QUEUES.recrawl)
    const q = bossEnqueuer(rt.boss)
    const data = { areaId: 'hcmc-district-7', source: 'osm' as const }
    expect(await q.send(QUEUES.recrawl, data, { key: 'k1', startAfterSeconds: 3600 })).toBe(true)
    expect(await q.send(QUEUES.recrawl, data, { key: 'k1' })).toBe(false)
    expect(await q.send(QUEUES.recrawl, data, { key: 'k2', startAfterSeconds: 3600 })).toBe(true)
  })

  test('recrawl schedules come from the area config', async () => {
    rt = await start({}, overpass)
    const n = await scheduleRecrawls(rt.boss, rt.areas)
    const expected = rt.areas.flatMap((a) => Object.values(a.recrawl).filter(Boolean)).length
    expect(n).toBe(expected)
    expect(n).toBeGreaterThan(0)
    const schedules = await rt.boss.getSchedules()
    expect(schedules.map((s) => s.key).sort()).toContain('hcmc-district-7/osm')
  })

  test('an unconfigured source fails to start with a code', async () => {
    rt = await start({}, overpass)
    await expect(
      rt.pipeline.startRun({
        areaId: 'hcmc-district-7',
        source: 'google_places',
        trigger: 'cli',
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'source_not_configured' })
    expect(await getCrawlRun(rt.db, '00000000-0000-4000-8000-000000000000')).toBeNull()
  })
})

describe('crawl CLI', () => {
  const capture = () => {
    const out: string[] = []
    const err: string[] = []
    return {
      io: { out: (s: string) => void out.push(s), err: (s: string) => void err.push(s) },
      out,
      err,
    }
  }

  test('dry run prints the run counts and the first candidates', async () => {
    const c = capture()
    const code = await main(
      ['--area', 'hcmc-district-7', '--source', 'osm', '--dry-run', '--show', '2'],
      { ANTHROPIC_API_KEY: 'sk-not-real-but-secret' },
      c.io,
      { fetch: overpass },
    )
    expect(code).toBe(0)
    const text = c.out.join('')
    const report = JSON.parse(text.slice(0, text.indexOf('\n}\n') + 2)) as Report
    expect(report.runs).toHaveLength(1)
    expect(report.runs[0]).toMatchObject({
      source: 'osm',
      status: 'succeeded',
      candidates: 3,
      emitted: 3,
      outcomes: { dry_run: 3 },
      droppedByReason: { unnamed: 1 },
      merge: { created: 3, merged: 0, ambiguous: 0 },
    })
    expect(report.totals).toMatchObject({ fetched: 1, candidates: 3, emitted: 3 })
    const lines = text
      .slice(text.indexOf('\n}\n') + 3)
      .trim()
      .split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0]!)).toMatchObject({
      sourceRef: 'way/1001',
      name: 'Alpha Football Pitch',
    })
    expect(c.err.join('')).toMatch(/osm\s+succeeded\s+1\s+3\s+0\s+unnamed=1/)
    // Config is reported without secret values.
    expect(c.err.join('')).toContain('"llmExtractor":true')
    expect(c.err.join('')).not.toContain('sk-not-real-but-secret')
  })

  test('dry run with --dedupe reports the matcher; --geocode needs a geocoder; both need --dry-run', async () => {
    const c = capture()
    const code = await main(
      ['--area', 'hcmc-district-7', '--source', 'osm', '--dry-run', '--dedupe'],
      {},
      c.io,
      { fetch: overpass },
    )
    expect(code).toBe(0)
    const text = c.out.join('')
    const report = JSON.parse(text.slice(0, text.indexOf('\n}\n') + 2)) as Report
    expect(report.dedupe).toMatchObject({ entities: 3, merged: 0, mergeDeferred: 0 })
    const g = capture()
    expect(
      await main(
        ['--area', 'hcmc-district-7', '--source', 'osm', '--dry-run', '--geocode', '3'],
        {},
        g.io,
      ),
    ).toBe(2)
    expect(g.err.join('')).toContain('geocoder_not_configured')
    const r = capture()
    expect(
      await main(
        ['--area', 'hcmc-district-7', '--source', 'osm', '--dedupe'],
        { DATABASE_URL: 'pglite://memory', INGEST_URL: 'https://api.example.test' },
        r.io,
      ),
    ).toBe(2)
    expect(r.err.join('')).toContain('--dedupe and --geocode need --dry-run')
  })

  test('usage errors and unavailable sources answer with codes', async () => {
    const a = capture()
    expect(await main(['--source', 'osm', '--dry-run'], {}, a.io)).toBe(2)
    expect(a.err.join('')).toContain('--area is required')

    const a2 = capture()
    expect(await main(['--area', 'hcmc-district-7', '--dry-run'], {}, a2.io)).toBe(2)
    expect(a2.err.join('')).toContain('--sources is required')

    const b = capture()
    expect(
      await main(
        ['--area', 'hcmc-district-7', '--source', 'osm'],
        { DATABASE_URL: 'pglite://memory' },
        b.io,
      ),
    ).toBe(2)
    expect(b.err.join('')).toContain('ingest_not_configured')

    const c = capture()
    expect(
      await main(['--area', 'hcmc-district-7', '--source', 'google_places', '--dry-run'], {}, c.io),
    ).toBe(1)
    expect(c.err.join('')).toContain('source_not_configured')
    expect(c.err.join('')).toMatch(/google_places\s+not_started\(source_not_configured\)/)

    const d = capture()
    expect(await main(['--help'], {}, d.io)).toBe(0)
    expect(d.out.join('')).toContain('Usage: crawl')
  })
})

describe('OSM extract source (ADR 0038)', () => {
  const noNetwork: FetchLike = async () => {
    throw new Error('the extract is cached: no network')
  }

  test('real runs post candidates with ODbL attribution and record vanished objects as not_seen', async () => {
    const cache = await seedExtractCache()
    try {
      const posted: {
        sourceRef: string
        observations: { field: string }[]
        nameLabel?: unknown
      }[] = []
      const ingest: FetchLike = async (_url, init) => {
        posted.push(JSON.parse(String(init?.body)))
        return Response.json({ venueId: `v${posted.length}`, outcome: 'created' })
      }
      rt = await start(
        {
          INGEST_URL: 'http://ingest.test',
          INTERNAL_SERVICE_TOKEN: 'token-not-real',
          CRAWL_CACHE_DIR: cache,
        },
        noNetwork,
        ingest,
      )
      const first = await rt.pipeline.startRun({
        areaId: 'ha-noi',
        source: 'osm_extract',
        trigger: 'schedule',
        dryRun: false,
      })
      const one = await runUntilFinished(rt, first.id, { timeoutMs: 45_000, pollMs: 100 })
      expect(one).toMatchObject({ status: 'succeeded', candidates: 2, emitted: 2 })
      expect(one.reasons).toMatchObject({
        osm_venues: 2,
        osm_first_seen: 2,
        osm_generated_names: 1,
        osm_generated_near_street: 1,
      })
      expect(one.reasons).not.toHaveProperty('unnamed')
      expect(posted.map((p) => p.sourceRef).sort()).toEqual(['way/101', 'way/102'])
      // The unnamed pitch is published with a generated label, never as a name observation.
      const unnamed = posted.find((p) => p.sourceRef === 'way/102')!
      expect(unnamed.nameLabel).toEqual({ key: 'nearStreet', params: { place: 'Lotus Street' } })
      expect(unnamed.observations.map((o) => o.field)).not.toContain('name')

      // Next week's extract: way/101 is gone from OpenStreetMap.
      await seedExtractCache('osm_extract', EXTRACT_VENUES.slice(1), {
        root: cache,
        md5: 'fedcba9876543210fedcba9876543210',
        version: '2026-12-14T21:00:00.000Z',
      })
      const second = await rt.pipeline.startRun({
        areaId: 'ha-noi',
        source: 'osm_extract',
        trigger: 'schedule',
        dryRun: false,
        force: true,
      })
      const two = await runUntilFinished(rt, second.id, { timeoutMs: 45_000, pollMs: 100 })
      // The unnamed way/102 is still listed and published again (its label unchanged).
      expect(two).toMatchObject({ status: 'succeeded', candidates: 1 })
      expect(two.reasons).toMatchObject({ not_seen: 1 })
      const items = await listCrawlSourceItems(rt.db, 'osm_extract', 'ha-noi')
      expect(items.map((i) => [i.itemRef, i.status])).toEqual([
        ['way/101', 'not_seen'],
        ['way/102', 'present'],
      ])
      const events = await listCrawlItemEvents(rt.db, 'osm_extract', 'ha-noi')
      expect(events.map((e) => `${e.event}:${e.itemRef}`)).toEqual([
        'first_seen:way/101',
        'first_seen:way/102',
        'not_seen:way/101',
      ])
    } finally {
      await rm(cache, { recursive: true, force: true })
    }
  })

  test('the CLI runs several areas; a dry run leaves the ledger alone', async () => {
    const cache = await seedExtractCache()
    try {
      const out: string[] = []
      const err: string[] = []
      const code = await main(
        ['--area', 'ha-noi,da-nang', '--source', 'osm_extract', '--dry-run'],
        { CRAWL_CACHE_DIR: cache },
        { out: (s) => void out.push(s), err: (s) => void err.push(s) },
        { fetch: noNetwork },
      )
      expect(code).toBe(0)
      const text = out.join('')
      const report = JSON.parse(text.slice(0, text.indexOf('\n}\n') + 2)) as Report
      expect(report.area).toBe('ha-noi,da-nang')
      expect(report.runs.map((r) => [r.area, r.candidates])).toEqual([
        ['ha-noi', 2],
        ['da-nang', 1],
      ])
      expect(report.totals.merge).toMatchObject({ created: 3 })
      expect(err.join('')).toMatch(/da-nang\/osm_extract\s+succeeded/)
      expect(err.join('')).toContain('"datasetCache":true')
    } finally {
      await rm(cache, { recursive: true, force: true })
    }
  })

  test('without CRAWL_CACHE_DIR the source does not start', async () => {
    rt = await start({}, noNetwork)
    await expect(
      rt.pipeline.startRun({
        areaId: 'ha-noi',
        source: 'osm_extract',
        trigger: 'cli',
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'source_not_configured' })
    await expect(
      rt.pipeline.startRun({
        areaId: 'ha-noi',
        source: 'commoncrawl',
        trigger: 'cli',
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'source_not_configured' })
  })
})
