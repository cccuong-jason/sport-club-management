import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CONFIG_MODULES,
  createConfigReader,
  effectiveJobs,
  listOpsAreas,
  listOpsRunRequests,
  publishConfig,
  requestOpsRun,
  type Database,
  type OpsActor,
} from '@scm/core'
import { syncCrawlSources, type CrawlSourceDefinition } from '@scm/core/crawler'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import { CrawlError, loadAreas } from '@scm/crawler'
import { loadEnv } from '../src/env'
import {
  areaRows,
  crawlRetentionLive,
  cronChanges,
  liveConfig,
  politeSourceWiring,
  runRequestsHandler,
  syncAreas,
} from '../src/ops-portal'
import { createScheduler, type JobContext } from '../src/scheduler'

/*
 * The worker's side of the ops portal (ADR 0044) on PGlite: run requests become runs (one per
 * source; refusals recorded with their code), areas are copied in, and published config
 * reaches the jobs without a restart (politeness, retention with env on top, crons).
 */

const T0 = new Date('2026-12-11T03:00:00Z')
let db: Database
let client: Awaited<ReturnType<typeof openPglite>>['client']
const operator: OpsActor = { kind: 'token', id: 'alice', role: 'operator' }
const admin: OpsActor = { kind: 'cli', name: 'test', role: 'admin' }

const ctx = (now = T0): JobContext => ({
  now: () => now,
  signal: new AbortController().signal,
  log: () => {},
})

function source(id: string): CrawlSourceDefinition {
  return {
    id,
    adapter: 'web_page',
    candidateSource: 'web_page',
    description: id,
    baseUrl: null,
    allowedPaths: [],
    rateLimitMs: 2000,
    robotsPolicy: 'respect',
    enabled: true,
    granularity: 'area',
    cellSizeKm: null,
    recrawlDays: 30,
    priority: 50,
    settings: {},
  }
}

beforeAll(async () => {
  const opened = await openPglite('pglite://memory')
  db = opened.db
  client = opened.client
  await migratePglite(db)
  await syncCrawlSources(db, [source('web_page'), source('toplist')])
  await syncAreas(db, loadAreas())
}, 120_000)

afterAll(async () => {
  await client.close()
})

describe('areas', () => {
  test('every configured area is copied; provinces are their own province', async () => {
    const areas = loadAreas()
    const rows = await listOpsAreas(db)
    expect(rows).toHaveLength(areas.length)
    const province = areas.find((a) => a.kind === 'province')!
    expect(rows.find((r) => r.id === province.id)!.provinceId).toBe(province.id)
    const district = areas.find((a) => a.kind === 'district' && a.province)
    if (district) expect(rows.find((r) => r.id === district.id)!.provinceId).toBe(district.province)
    expect(areaRows([{ ...province, kind: 'district', province: null }])[0]!.provinceId).toBeNull()
  })
})

describe('run requests', () => {
  test('each source starts a run or records why not; the request is closed once', async () => {
    const area = loadAreas()[0]!.id
    const req = await requestOpsRun(db, operator, {
      areaId: area,
      sourceIds: ['web_page', 'toplist'],
      dryRun: true,
      force: true,
      maxPages: 5,
    })
    const calls: unknown[] = []
    const handler = runRequestsHandler({
      db,
      pipeline: {
        async startRun(input) {
          calls.push(input)
          if (input.source === 'toplist') throw new CrawlError('source_disabled', false)
          return { id: '0193c0de-0000-7000-8000-00000000000a' } as Awaited<
            ReturnType<Parameters<typeof runRequestsHandler>[0]['pipeline']['startRun']>
          >
        },
      },
    })
    expect(await handler(ctx())).toEqual({
      requests: 1,
      runsStarted: 1,
      sourcesNotStarted: 1,
      claimsLost: 0,
    })
    expect(calls).toEqual([
      { areaId: area, source: 'web_page', trigger: 'api', dryRun: true, force: true, maxPages: 5 },
      { areaId: area, source: 'toplist', trigger: 'api', dryRun: true, force: true, maxPages: 5 },
    ])
    const [done] = (await listOpsRunRequests(db)).items.filter((r) => r.id === req.id)
    expect(done).toMatchObject({
      status: 'started',
      results: {
        web_page: { runId: '0193c0de-0000-7000-8000-00000000000a' },
        toplist: { error: 'source_disabled' },
      },
    })
    expect(await handler(ctx())).toEqual({
      requests: 0,
      runsStarted: 0,
      sourcesNotStarted: 0,
      claimsLost: 0,
    })
  })

  test('a request no source could start is failed; unexpected errors propagate', async () => {
    const area = loadAreas()[0]!.id
    const req = await requestOpsRun(db, operator, {
      areaId: area,
      sourceIds: ['web_page'],
      dryRun: false,
    })
    const refusing = runRequestsHandler({
      db,
      pipeline: {
        async startRun() {
          throw new CrawlError('ingest_not_configured', false)
        },
      },
    })
    expect((await refusing(ctx())).sourcesNotStarted).toBe(1)
    expect((await listOpsRunRequests(db, { status: 'failed' })).items.map((r) => r.id)).toContain(
      req.id,
    )

    await requestOpsRun(db, operator, { areaId: area, sourceIds: ['web_page'], dryRun: true })
    const broken = runRequestsHandler({
      db,
      pipeline: {
        async startRun() {
          throw new Error('boom')
        },
      },
    })
    await expect(broken(ctx(new Date(T0.getTime() + 60_000)))).rejects.toThrow('boom')
  })
})

describe('live config', () => {
  test('politeness overrides reach source spacing, recrawl days and host spacing after the TTL', async () => {
    let clock = 0
    const reader = createConfigReader(db, { ttlMs: 1000, now: () => clock })
    const live = liveConfig(reader, 'crawl_politeness', CONFIG_MODULES.crawl_politeness.defaults)
    await live.refresh()
    const wiring = politeSourceWiring(() => live.current(), {
      sourceIntervalMs: () => 2000,
      recrawlDays: () => 30,
    })
    expect(wiring.sourceIntervalMs('toplist')).toBe(2000)
    expect(wiring.hostInterval('www.toplist.vn', () => 1500)).toBe(1500)
    await publishConfig(db, admin, 'crawl_politeness', {
      document: {
        hostIntervalsMs: { 'toplist.vn': 9000 },
        sources: { toplist: { rateLimitMs: 4000, recrawlDays: 7 } },
      },
      baseVersion: 0,
    })
    clock = 1000
    await live.refresh()
    expect(wiring.sourceIntervalMs('toplist')).toBe(4000)
    expect(wiring.recrawlDays('toplist')).toBe(7)
    expect(wiring.recrawlDays('web_page')).toBe(30)
    expect(wiring.hostInterval('www.toplist.vn', () => 1500)).toBe(9000)
  })

  test('a failing reader keeps the last value', async () => {
    const live = liveConfig(
      {
        get: async () => Promise.reject(new Error('down')),
        read: async () => Promise.reject(new Error('x')),
        invalidate: () => {},
      },
      'crawl_politeness',
      CONFIG_MODULES.crawl_politeness.defaults,
    )
    await live.refresh()
    expect(live.current()).toEqual(CONFIG_MODULES.crawl_politeness.defaults)
  })

  test('crawl retention: stored values, each env variable that is set wins', async () => {
    await publishConfig(db, admin, 'crawl_retention', {
      document: { ...CONFIG_MODULES.crawl_retention.defaults, snapshotDays: 120, jobKeyDays: 20 },
      baseVersion: 0,
    })
    const reader = createConfigReader(db)
    const raw = { DATABASE_URL: 'pglite://memory', CRAWL_RETENTION_JOB_KEY_DAYS: '9' }
    const env = loadEnv(raw)
    expect(await crawlRetentionLive(reader, env, raw)()).toMatchObject({
      snapshotDays: 120,
      jobKeyDays: 9,
    })
  })

  test('crons: stored crons apply without a restart; env-set crons win', async () => {
    const scheduler = createScheduler({
      db,
      boss: null,
      jobs: effectiveJobs({ scheduler: true, disabled: [], crons: {} }),
      handlers: { discovery_refresh: async () => ({}) },
      now: () => T0,
    })
    const current = scheduler.jobs
    const stored = {
      discovery_refresh: '*/20 * * * *',
      retention: '0 4 * * *',
      rate_limit_cleanup: '0 5 * * *',
    } as const
    const changes = cronChanges(stored, { retention: '0 1 * * *' }, current)
    expect(changes).toEqual({ discovery_refresh: '*/20 * * * *', rate_limit_cleanup: '0 5 * * *' })
    expect(await scheduler.applyCrons(changes)).toEqual(['discovery_refresh', 'rate_limit_cleanup'])
    expect(scheduler.jobs.find((j) => j.name === 'discovery_refresh')!.cron).toBe('*/20 * * * *')
    expect(await scheduler.applyCrons(changes)).toEqual([])
    const rows = await client.query<{ cron: string }>(
      `select cron from scheduled_jobs where job = 'discovery_refresh'`,
    )
    expect(rows.rows[0]!.cron).toBe('*/20 * * * *')
  })
})
