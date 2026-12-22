import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CRAWLER_TABLES,
  bumpCrawlRun,
  createCrawlRun,
  finishCrawlRun,
  getApiUsage,
  getCrawlRun,
  getCrawlSnapshot,
  isCrawlJobDone,
  listCrawlRuns,
  markCrawlJobDone,
  reserveApiCall,
  reserveCrawlPage,
  reserveCrawlTokens,
  reserveHostSlot,
  saveCrawlSnapshot,
  settleApiCall,
  settleCrawlTokens,
  withCrawler,
} from '../src/crawler'
import { withClub } from '../src/db/client'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb

/** Drizzle wraps the Postgres error; the reason is in `cause`. */
async function expectDenied(p: Promise<unknown>, what: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, `${what} should be denied`).toBeInstanceOf(Error)
  const cause = (err as Error & { cause?: Error }).cause
  expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
}
const hour = () => new Date(Date.now() + 3_600_000)

beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const newRun = (over: Partial<Parameters<typeof createCrawlRun>[1]> = {}) =>
  createCrawlRun(t.db, {
    areaId: 'test-area',
    source: 'osm',
    trigger: 'cli',
    dryRun: false,
    maxPages: 2,
    maxLlmTokens: 1000,
    deadlineAt: hour(),
    ...over,
  })

describe('crawl runs', () => {
  test('counters, outcomes and reasons add up atomically', async () => {
    const run = await newRun()
    await Promise.all([
      bumpCrawlRun(t.db, run.id, { discovered: 3, jobsPending: 3 }),
      bumpCrawlRun(t.db, run.id, { emitted: 1, jobsPending: -1, outcomes: { created: 1 } }),
      bumpCrawlRun(t.db, run.id, { emitted: 1, jobsPending: -1, outcomes: { created: 1 } }),
      bumpCrawlRun(t.db, run.id, {
        skipped: 3,
        jobsPending: -1,
        reasons: { unnamed: 2, robots_disallowed: 1 },
      }),
    ])
    const r = (await getCrawlRun(t.db, run.id))!
    expect(r).toMatchObject({
      discovered: 3,
      emitted: 2,
      skipped: 3,
      jobsPending: 0,
      outcomes: { created: 2 },
      reasons: { unnamed: 2, robots_disallowed: 1 },
      lastErrorCode: 'robots_disallowed',
      status: 'running',
    })
  })

  test('rejects reason codes that are not snake_case; pending never goes negative', async () => {
    const run = await newRun()
    await expect(bumpCrawlRun(t.db, run.id, { reasons: { "x'); drop": 1 } })).rejects.toThrow()
    await bumpCrawlRun(t.db, run.id, { jobsPending: -5 })
    expect((await getCrawlRun(t.db, run.id))!.jobsPending).toBe(0)
  })

  test('page budget stops at maxPages', async () => {
    const run = await newRun({ maxPages: 2 })
    const got = await Promise.all([1, 2, 3, 4].map(() => reserveCrawlPage(t.db, run.id)))
    expect(got.filter(Boolean)).toHaveLength(2)
    expect((await getCrawlRun(t.db, run.id))!.pagesFetched).toBe(2)
  })

  test('token budget counts reservations and settles to actual usage', async () => {
    const run = await newRun({ maxLlmTokens: 1000 })
    expect(await reserveCrawlTokens(t.db, run.id, 600)).toBe(true)
    expect(await reserveCrawlTokens(t.db, run.id, 600)).toBe(false)
    await settleCrawlTokens(t.db, run.id, { estimate: 600, inputTokens: 300, outputTokens: 50 })
    expect(await reserveCrawlTokens(t.db, run.id, 600)).toBe(true)
    const r = (await getCrawlRun(t.db, run.id))!
    expect(r).toMatchObject({ llmInputTokens: 300, llmOutputTokens: 50, llmCalls: 1 })
  })

  test('a run finishes once, and a finished run grants no budget', async () => {
    const run = await newRun({ maxPages: 10 })
    expect(await finishCrawlRun(t.db, run.id, 'stopped', 'budget_pages')).toBe(true)
    expect(await finishCrawlRun(t.db, run.id, 'succeeded')).toBe(false)
    expect(await reserveCrawlPage(t.db, run.id)).toBe(false)
    const r = (await getCrawlRun(t.db, run.id))!
    expect(r.status).toBe('stopped')
    expect(r.stopReason).toBe('budget_pages')
    expect(r.finishedAt).not.toBeNull()
  })

  test('lists runs newest first, filtered by area and source', async () => {
    await newRun({ areaId: 'other-area', source: 'google_places' })
    const runs = await listCrawlRuns(t.db, { areaId: 'other-area' })
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((r) => r.areaId === 'other-area' && r.source === 'google_places')).toBe(true)
  })
})

describe('snapshots, job keys and host slots', () => {
  test('a snapshot seen again keeps its first fetch', async () => {
    const run = await newRun()
    const meta = {
      key: 'crawl/osm/aaa.json',
      runId: run.id,
      source: 'osm' as const,
      sourceRef: 'overpass:test-area',
      url: null,
      kind: 'osm-overpass',
      contentType: 'application/json',
      byteSize: 2,
      sha256: 'aaa',
      httpStatus: 200,
      fetchedAt: '2026-12-01T00:00:00.000Z',
      publishedAt: null,
      related: [],
    }
    await saveCrawlSnapshot(t.db, meta)
    await saveCrawlSnapshot(t.db, { ...meta, fetchedAt: '2026-12-02T00:00:00.000Z' })
    expect(await getCrawlSnapshot(t.db, meta.key)).toEqual(meta)
    expect(await getCrawlSnapshot(t.db, 'crawl/osm/none.json')).toBeNull()
  })

  test('an idempotency key is taken once', async () => {
    expect(await isCrawlJobDone(t.db, 'emit:k1')).toBe(false)
    const input = { key: 'emit:k1', queue: 'crawl-emit', runId: null, outcome: 'created' }
    const results = await Promise.all([
      markCrawlJobDone(t.db, input),
      markCrawlJobDone(t.db, input),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await isCrawlJobDone(t.db, 'emit:k1')).toBe(true)
  })

  test('host slots space requests by the interval', async () => {
    const first = await reserveHostSlot(t.db, 'example.test', 1000)
    const second = await reserveHostSlot(t.db, 'example.test', 1000)
    const third = await reserveHostSlot(t.db, 'example.test', 1000)
    expect(first).toBe(0)
    expect(second).toBeGreaterThan(800)
    expect(third).toBeGreaterThan(1800)
    expect(await reserveHostSlot(t.db, 'other.test', 1000)).toBe(0)
  })
})

describe('roles: crawler tables and club tables do not cross', () => {
  test('scm_app (web, api) cannot read or write crawler tables', async () => {
    const admin = await seedUser(t, 'Crawler Role Admin')
    const club = await seedClub(t, 'Crawler Role Club', admin)
    const asApp = (q: ReturnType<typeof sql.raw>) =>
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) => tx.execute(q))
    for (const table of CRAWLER_TABLES) {
      await expectDenied(asApp(sql.raw(`select count(*) from ${table}`)), table)
    }
    await expectDenied(
      asApp(sql.raw(`insert into crawl_host_slots (host, next_slot_at) values ('x', now())`)),
      'insert',
    )
  })

  test('scm_crawler cannot read club or user tables', async () => {
    for (const table of ['clubs', 'users', 'club_members', 'fund_transactions']) {
      await expectDenied(
        withCrawler(t.db, (tx) => tx.execute(sql.raw(`select count(*) from ${table}`))),
        table,
      )
    }
  })

  test('RLS is enabled and forced on every crawler table', async () => {
    const r = await t.raw.execute(
      sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('crawl_runs','crawl_snapshots','crawl_job_keys','crawl_host_slots','crawl_api_usage')`,
    )
    const rows = (
      r as unknown as { rows: { relrowsecurity: boolean; relforcerowsecurity: boolean }[] }
    ).rows
    expect(rows).toHaveLength(CRAWLER_TABLES.length)
    expect(rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true)
  })
})

describe('paid API ledger (ADR 0058)', () => {
  const RUN = '0190a000-0000-7000-8000-000000000001'
  const OTHER = '0190a000-0000-7000-8000-000000000002'
  const call = (over: Partial<Parameters<typeof reserveApiCall>[1]> = {}) => ({
    provider: 'exa',
    day: '2026-12-23',
    runId: RUN,
    costMicros: 7_000,
    ...over,
  })

  test('parallel reservations never pass the daily cap', async () => {
    const limits = { maxRequestsPerRun: 100, dailyCostMicros: 21_000 }
    const got = await Promise.all(
      Array.from({ length: 8 }, () => reserveApiCall(t.db, call(), limits)),
    )
    expect(got.filter((r) => r === 'ok')).toHaveLength(3)
    expect(got.filter((r) => r === 'budget_cost')).toHaveLength(5)
    expect(await getApiUsage(t.db, 'exa', { day: '2026-12-23' })).toEqual({
      requests: 3,
      costMicros: 21_000,
    })
  })

  test('settling frees what the call did not cost; another day starts at zero', async () => {
    await settleApiCall(t.db, call(), 5_000)
    expect(await getApiUsage(t.db, 'exa', { runId: RUN })).toEqual({
      requests: 3,
      costMicros: 19_000,
    })
    const next = call({ day: '2026-12-24' })
    expect(await reserveApiCall(t.db, next, { maxRequestsPerRun: 4, dailyCostMicros: 7_000 })).toBe(
      'ok',
    )
    // The run cap counts every day of the run; another run has its own.
    expect(
      await reserveApiCall(t.db, next, { maxRequestsPerRun: 4, dailyCostMicros: 1_000_000 }),
    ).toBe('budget_requests')
    expect(
      await reserveApiCall(t.db, call({ day: '2026-12-25', runId: OTHER }), {
        maxRequestsPerRun: 4,
        dailyCostMicros: 7_000,
      }),
    ).toBe('ok')
  })

  test('the crawler cannot delete the ledger', async () => {
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_api_usage`)),
      'delete ledger',
    )
  })
})
