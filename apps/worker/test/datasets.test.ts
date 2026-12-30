import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  CrawlError,
  loadAreas,
  loadOvertureConfig,
  loadRegistryConfig,
  memoryItemLedger,
  overtureRulesHash,
  type DatasetsConfig,
  type SourceDefinition,
} from '@scm/crawler'
import type { Database } from '@scm/core'
import {
  datasetsConfig,
  osmExtractRefreshHandler,
  overtureRefreshHandler,
  refreshAreas,
} from '../src/datasets'
import { EXTRACT_VENUES, EXTRACT_VERSION, seedExtractCache } from './extract-cache'

const areas = loadAreas()
const osmRow = loadRegistryConfig().sources.find((s) => s.id === 'osm_extract')!
const noNetwork = async () => {
  throw new Error('no network in this test')
}
const ctx = (signal = new AbortController().signal) => ({
  now: () => new Date(),
  signal,
  log: () => {},
})

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const ds = (cacheDir: string | null): DatasetsConfig => ({
  cacheDir,
  fetch: noNetwork,
  userAgent: 'test',
  ledger: memoryItemLedger(),
  areas,
})

function fakePipeline(fail: (areaId: string) => Error | null = () => null, source = 'osm_extract') {
  const started: string[] = []
  return {
    started,
    pipeline: {
      async startRun(input: { areaId: string; source: string; trigger: string; dryRun: boolean }) {
        const e = fail(input.areaId)
        if (e) throw e
        expect(input).toMatchObject({ source, trigger: 'schedule', dryRun: false })
        started.push(input.areaId)
        return { id: `run-${input.areaId}` } as never
      },
    },
  }
}

describe('datasets in the worker', () => {
  test('the config takes the cache dir from env and binds the ledger to Postgres', () => {
    const db = {} as Database
    const base = { db, fetch: noNetwork, userAgent: 'ua', areas, blockedHosts: ['x.vn'] }
    const on = datasetsConfig({ ...base, env: { CRAWL_CACHE_DIR: '/data/cache' } })
    expect(on).toMatchObject({ cacheDir: '/data/cache', userAgent: 'ua', blockedHosts: ['x.vn'] })
    expect(typeof on.ledger?.reconcile).toBe('function')
    expect(datasetsConfig({ ...base, env: { CRAWL_CACHE_DIR: undefined } }).cacheDir).toBeNull()
  })

  test('refresh areas are the provinces and cities only', () => {
    const ids = refreshAreas(areas).map((a) => a.id)
    expect(ids).toHaveLength(34)
    expect(ids).toContain('ha-noi')
    expect(ids).not.toContain('hcmc-district-7')
  })

  test('osm_extract_refresh prepares the extract once and starts a run per province', async () => {
    const dir = await seedExtractCache()
    dirs.push(dir)
    const f = fakePipeline()
    const handler = osmExtractRefreshHandler({
      rows: [osmRow, { ...osmRow, id: 'osm_extract_off', enabled: false }, rowOf('osm')],
      datasets: ds(dir),
      areas,
      pipeline: f.pipeline,
    })
    expect(await handler(ctx())).toEqual({
      sources: 1,
      downloaded: 0,
      venues: EXTRACT_VENUES.length,
      started: 34,
      notStarted: 0,
    })
    expect(f.started).toContain('ho-chi-minh-city')
    expect(EXTRACT_VERSION).toMatch(/^2026-/)
  })

  test('a province that cannot start is counted; a retryable error fails the job', async () => {
    const dir = await seedExtractCache()
    dirs.push(dir)
    const some = fakePipeline((id) =>
      id === 'ha-noi' ? new CrawlError('source_disabled', false) : null,
    )
    const r = await osmExtractRefreshHandler({
      rows: [osmRow],
      datasets: ds(dir),
      areas,
      pipeline: some.pipeline,
    })(ctx())
    expect(r).toMatchObject({ started: 33, notStarted: 1 })

    const busy = fakePipeline(() => new CrawlError('upstream_busy', true))
    await expect(
      osmExtractRefreshHandler({
        rows: [osmRow],
        datasets: ds(dir),
        areas,
        pipeline: busy.pipeline,
      })(ctx()),
    ).rejects.toMatchObject({ code: 'upstream_busy' })
  })

  test('stops between provinces when the lease is lost; nothing without a cache dir', async () => {
    const dir = await seedExtractCache()
    dirs.push(dir)
    const ac = new AbortController()
    ac.abort()
    const f = fakePipeline()
    const r = await osmExtractRefreshHandler({
      rows: [osmRow],
      datasets: ds(dir),
      areas,
      pipeline: f.pipeline,
    })(ctx(ac.signal))
    expect(r).toMatchObject({ sources: 1, started: 0 })
    const none = await osmExtractRefreshHandler({
      rows: [osmRow],
      datasets: ds(null),
      areas,
      pipeline: f.pipeline,
    })(ctx())
    expect(none).toEqual({ sources: 0, downloaded: 0, venues: 0, started: 0, notStarted: 0 })
  })
})

/** A cache holding this month's release, read under today's rules. */
async function seedOvertureCache(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'scm-overture-'))
  dirs.push(root)
  const dir = join(root, 'overture')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'release.json'),
    JSON.stringify({ release: '2026-12-16.0', checkedAt: new Date().toISOString() }),
  )
  await writeFile(
    join(dir, 'places-2026-12-16.0.json'),
    JSON.stringify({
      format: 'overture-places-v1',
      release: '2026-12-16.0',
      rules: overtureRulesHash(loadOvertureConfig()),
      version: '2026-12-16T00:00:00.000Z',
      sourceUrl: 'https://stac.overturemaps.org/x',
      outlinesMd5: 'b'.repeat(32),
      read: { bytes: 1, rows: 1, groups: 1, files: 1 },
      places: [],
      dropped: {},
      droppedIds: {},
    }),
  )
  return root
}

describe('overture_refresh (ADR 0073)', () => {
  test('does nothing while the source is off, which is how it ships', async () => {
    const f = fakePipeline(undefined, 'overture')
    const rows = loadRegistryConfig().sources
    const run = overtureRefreshHandler({
      rows,
      datasets: ds(await seedOvertureCache()),
      areas,
      pipeline: f.pipeline,
    })
    expect(await run(ctx())).toMatchObject({ sources: 0, started: 0 })
    expect(f.started).toEqual([])
  })

  test('switched on, it starts one run per province from the cached release', async () => {
    const f = fakePipeline(undefined, 'overture')
    const rows = loadRegistryConfig().sources.map((r) =>
      r.id === 'overture' ? { ...r, enabled: true } : r,
    )
    const run = overtureRefreshHandler({
      rows,
      datasets: ds(await seedOvertureCache()),
      areas,
      pipeline: f.pipeline,
    })
    expect(await run(ctx())).toEqual({
      sources: 1,
      downloaded: 0,
      venues: 0,
      started: 34,
      notStarted: 0,
    })
  })
})

function rowOf(id: string): SourceDefinition {
  return loadRegistryConfig().sources.find((s) => s.id === id)!
}
