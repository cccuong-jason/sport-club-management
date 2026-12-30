import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CELL_RULES,
  CRAWL_REGISTRY_TABLES,
  FRONTIER_RULES,
  checkpointCrawlCell,
  claimCrawlCells,
  claimDueFrontier,
  completeFrontier,
  createCrawlRun,
  failCrawlCell,
  failFrontier,
  finishCrawlCell,
  getCrawlCell,
  getCrawlRun,
  getFrontierEntry,
  listCrawlSources,
  offerFrontier,
  recordCrawlSourceRun,
  setCrawlSourceEnabled,
  syncCrawlSources,
  withCrawler,
  type CrawlSourceDefinition,
  type FrontierOfferRow,
} from '../src/crawler'
import { withClub } from '../src/db/client'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

/*
 * Crawl registry, cells and frontier on a real Postgres (PGlite): roles and RLS, the sync
 * rule, race-safe claims (two workers), leases, backoff and idempotent completion.
 */

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
  await syncCrawlSources(t.db, [
    def('web_page'),
    def('duckduckgo', { adapter: 'web_search', granularity: 'locality' }),
    def('toplist', {
      adapter: 'directory',
      baseUrl: 'https://toplist.vn',
      candidateSource: 'directory_site',
    }),
  ])
}, 120_000)
afterAll(async () => {
  await t.close()
})

function def(id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition {
  return {
    id,
    adapter: 'web_page',
    candidateSource: 'web_page',
    description: '',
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
    ...over,
  }
}

const T0 = new Date('2026-12-05T01:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const lease = { leaseMinutes: 60, perHost: 20 }
const run = async () =>
  (
    await createCrawlRun(t.db, {
      areaId: 'hcmc-district-7',
      source: 'web_page',
      sourceId: 'duckduckgo',
      trigger: 'cli',
      dryRun: true,
      maxPages: 100,
      maxLlmTokens: 0,
      deadlineAt: new Date(Date.now() + 3_600_000),
    })
  ).id
let seq = 0
const offer = (path: string, priority = 50, host = 'a.example.vn'): FrontierOfferRow => ({
  url: `https://${host}/${path}`,
  canonicalUrl: `https://${host}/${path}`,
  host,
  sourceId: 'web_page',
  originSourceId: 'duckduckgo',
  areaId: `area-${seq}`,
  priority,
})

async function expectDenied(p: Promise<unknown>, what: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, `${what} should be denied`).toBeInstanceOf(Error)
  const cause = (err as Error & { cause?: Error }).cause
  expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
}

describe('roles and RLS', () => {
  test('scm_app reads only the kind and trust of a source, and writes nothing in the registry', async () => {
    const admin = await seedUser(t, 'Registry Role Admin')
    const club = await seedClub(t, 'Registry Role Club', admin)
    const asApp = (q: string) =>
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) => tx.execute(sql.raw(q)))
    // A venue page asks which kinds of source are on probation (ADR 0073).
    await asApp(`select candidate_source, trust from crawl_sources`)
    for (const table of CRAWL_REGISTRY_TABLES)
      await expectDenied(asApp(`select * from ${table}`), table)
    for (const table of CRAWL_REGISTRY_TABLES.filter((x) => x !== 'crawl_sources'))
      await expectDenied(asApp(`select count(*) from ${table}`), table)
    await expectDenied(asApp(`update crawl_sources set enabled = false`), 'update')
  })

  test('scm_crawler may not delete (state is updated, never removed)', async () => {
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_frontier`)),
      'delete frontier',
    )
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_sources`)),
      'delete sources',
    )
  })

  test('RLS is enabled and forced on every registry table', async () => {
    const r = await t.raw.execute(
      sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('crawl_sources','crawl_cells','crawl_frontier')`,
    )
    const rows = (
      r as unknown as { rows: { relrowsecurity: boolean; relforcerowsecurity: boolean }[] }
    ).rows
    expect(rows).toHaveLength(3)
    expect(rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true)
  })

  test('the database refuses bad rows', async () => {
    const bad = [
      sql`insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms) values ('Bad', 'web_page', 'web_page', 1000)`,
      sql`insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms) values ('x_src', 'ftp', 'web_page', 1000)`,
      sql`insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms) values ('x_src', 'directory', 'directory_site', 1000)`,
      sql`insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms) values ('x_src', 'web_page', 'web_page', 10)`,
      sql`insert into crawl_cells (area_id, source_id, cell_key) values ('a', 'web_page', 'bad key')`,
      sql`insert into crawl_cells (area_id, source_id, cell_key, status) values ('a', 'web_page', 'area', 'running')`,
      sql`insert into crawl_cells (area_id, source_id, cell_key) values ('a', 'nope', 'area')`,
      sql`insert into crawl_frontier (id, url, canonical_url, host, source_id, origin_source_id) values (gen_random_uuid(), 'x', 'http://a.vn/', 'a.vn', 'web_page', 'web_page')`,
      sql`insert into crawl_frontier (id, url, canonical_url, host, source_id, origin_source_id, status) values (gen_random_uuid(), 'x', 'https://a.vn/q', 'a.vn', 'web_page', 'web_page', 'claimed')`,
      sql`insert into crawl_runs (area_id, source, source_id, trigger, deadline_at, max_pages, max_llm_tokens) values ('a', 'osm', 'Bad Id', 'cli', now(), 1, 1)`,
    ]
    for (const q of bad) {
      const err = await withCrawler(t.db, (tx) => tx.execute(q)).catch((e: unknown) => e)
      expect(err, String(q.queryChunks.map(String).join(''))).toBeInstanceOf(Error)
    }
  })
})

describe('sources', () => {
  test('sync inserts, then updates everything but the operator switch; runs are projected', async () => {
    await syncCrawlSources(t.db, [
      def('site_a', {
        adapter: 'directory',
        candidateSource: 'directory_site',
        baseUrl: 'https://a.vn',
        allowedPaths: ['/san/*'],
        cellSizeKm: null,
        settings: { parser: 'toplist' },
      }),
    ])
    expect(await setCrawlSourceEnabled(t.db, 'site_a', false)).toBe(true)
    expect(await setCrawlSourceEnabled(t.db, 'missing', false)).toBe(false)
    await syncCrawlSources(t.db, [
      def('site_a', {
        adapter: 'directory',
        candidateSource: 'directory_site',
        baseUrl: 'https://a.vn',
        rateLimitMs: 5000,
        enabled: true,
        cellSizeKm: 1.5,
      }),
    ])
    await syncCrawlSources(t.db, [])
    const runId = await run()
    await recordCrawlSourceRun(t.db, 'site_a', {
      runId,
      status: 'succeeded',
      finishedAt: at(10).toISOString(),
      stats: { candidates: 4 },
    })
    // An older run finishing late does not overwrite the newer projection.
    await recordCrawlSourceRun(t.db, 'site_a', {
      runId,
      status: 'failed',
      finishedAt: at(5).toISOString(),
      stats: {},
    })
    const row = (await listCrawlSources(t.db)).find((s) => s.id === 'site_a')!
    expect(row).toMatchObject({
      enabled: false,
      rateLimitMs: 5000,
      cellSizeKm: 1.5,
      allowedPaths: [],
      lastRunId: runId,
      lastStatus: 'succeeded',
      lastStats: { candidates: 4 },
      lastRunAt: at(10).toISOString(),
    })
    expect((await getCrawlRun(t.db, runId))!.sourceId).toBe('duckduckgo')
  })
})

describe('cells', () => {
  test('claim, checkpoint, finish; not due until the recrawl (with grace); limit defers', async () => {
    const r1 = await run()
    const keys = ['l:quan-7', 'l:quan-8', 'l:quan-9', 'l:quan-7']
    expect(
      await claimCrawlCells(t.db, r1, 'c1', 'duckduckgo', keys, T0, {
        leaseMinutes: 60,
        force: false,
        limit: 2,
      }),
    ).toEqual({
      claimed: ['l:quan-7', 'l:quan-8'],
      notDue: 0,
      deferred: 1,
    })
    expect(await getCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-9')).toMatchObject({
      status: 'pending',
    })
    await checkpointCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-7', r1, { query: 2 }, 5)
    await checkpointCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-7', r1, { query: 3 }, 2)
    expect(await getCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-7')).toMatchObject({
      cursor: { query: 3 },
      found: 7,
      leaseRunId: r1,
    })
    await finishCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-7', r1, T0, 30)
    expect(await getCrawlCell(t.db, 'c1', 'duckduckgo', 'l:quan-7')).toMatchObject({
      status: 'done',
      cursor: null,
      leaseRunId: null,
      dueAt: at(30 * 24 * 60).toISOString(),
      finishedAt: T0.toISOString(),
    })
    const r2 = await run()
    expect(
      (
        await claimCrawlCells(t.db, r2, 'c1', 'duckduckgo', ['l:quan-7'], at(1), {
          leaseMinutes: 60,
          force: false,
        })
      ).notDue,
    ).toBe(1)
    const early = at(30 * 24 * 60 - CELL_RULES.dueGraceMinutes)
    expect(
      (
        await claimCrawlCells(t.db, r2, 'c1', 'duckduckgo', ['l:quan-7'], early, {
          leaseMinutes: 60,
          force: false,
        })
      ).claimed,
    ).toEqual(['l:quan-7'])
    expect(
      await claimCrawlCells(t.db, r2, 'c1', 'duckduckgo', [], T0, {
        leaseMinutes: 60,
        force: false,
      }),
    ).toEqual({ claimed: [], notDue: 0, deferred: 0 })
    expect(await getCrawlCell(t.db, 'c1', 'nope', 'area')).toBeNull()
  })

  test('a failed unit keeps its cursor and backs off; only the lease holder can settle it', async () => {
    const r1 = await run()
    await claimCrawlCells(t.db, r1, 'c2', 'duckduckgo', ['area'], T0, {
      leaseMinutes: 60,
      force: false,
    })
    await checkpointCrawlCell(t.db, 'c2', 'duckduckgo', 'area', r1, { page: 4 }, 3)
    const other = await run()
    await failCrawlCell(t.db, 'c2', 'duckduckgo', 'area', other, 'x', T0) // not the holder
    await finishCrawlCell(t.db, 'c2', 'duckduckgo', 'area', other, T0, 30)
    expect((await getCrawlCell(t.db, 'c2', 'duckduckgo', 'area'))!.status).toBe('running')
    await failCrawlCell(t.db, 'c2', 'duckduckgo', 'area', r1, 'Search Challenged!', T0)
    expect(await getCrawlCell(t.db, 'c2', 'duckduckgo', 'area')).toMatchObject({
      status: 'failed',
      attempts: 1,
      cursor: { page: 4 },
      lastErrorCode: 'internal_error', // not a code: stored as a generic one
      dueAt: at(60).toISOString(),
    })
    expect(
      (
        await claimCrawlCells(t.db, other, 'c2', 'duckduckgo', ['area'], at(59), {
          leaseMinutes: 60,
          force: false,
        })
      ).claimed,
    ).toEqual([])
    expect(
      (
        await claimCrawlCells(t.db, other, 'c2', 'duckduckgo', ['area'], at(60), {
          leaseMinutes: 60,
          force: false,
        })
      ).claimed,
    ).toEqual(['area'])
    await failCrawlCell(t.db, 'c2', 'duckduckgo', 'area', other, 'search_challenged', at(60))
    expect(await getCrawlCell(t.db, 'c2', 'duckduckgo', 'area')).toMatchObject({
      attempts: 2,
      dueAt: at(180).toISOString(),
      lastErrorCode: 'search_challenged',
    })
  })

  test('two workers claiming the same units at once split them; an expired lease can be taken over', async () => {
    const [a, b] = [await run(), await run()]
    const keys = Array.from({ length: 12 }, (_, i) => `g1.5:${i}`)
    const [x, y] = await Promise.all([
      claimCrawlCells(t.db, a, 'c3', 'duckduckgo', keys, T0, { leaseMinutes: 60, force: true }),
      claimCrawlCells(t.db, b, 'c3', 'duckduckgo', keys, T0, { leaseMinutes: 60, force: true }),
    ])
    expect(x.claimed.filter((k) => y.claimed.includes(k))).toEqual([])
    expect(new Set([...x.claimed, ...y.claimed]).size).toBe(12)
    const c = await run()
    expect(
      (
        await claimCrawlCells(t.db, c, 'c3', 'duckduckgo', keys, at(30), {
          leaseMinutes: 60,
          force: true,
        })
      ).claimed,
    ).toEqual([])
    expect(
      (
        await claimCrawlCells(t.db, c, 'c3', 'duckduckgo', keys, at(60), {
          leaseMinutes: 60,
          force: false,
        })
      ).claimed,
    ).toHaveLength(12)
  })
})

describe('frontier', () => {
  test('offers dedupe by canonical URL, raise priority only, and claim what is due', async () => {
    seq++
    const r1 = await run()
    const first = await offerFrontier(
      t.db,
      r1,
      [offer('x', 40), offer('x', 20), offer('y', 70)],
      T0,
      lease,
    )
    expect(first.map((e) => [e.url, e.priority, e.status, e.leaseRunId])).toEqual([
      ['https://a.example.vn/y', 70, 'claimed', r1],
      ['https://a.example.vn/x', 40, 'claimed', r1],
    ])
    const r2 = await run()
    expect(await offerFrontier(t.db, r2, [offer('x', 90)], at(1), lease)).toEqual([])
    expect((await getFrontierEntry(t.db, first[1]!.id))!.priority).toBe(90)
    await offerFrontier(t.db, r2, [offer('x', 10)], at(1), lease)
    expect((await getFrontierEntry(t.db, first[1]!.id))!.priority).toBe(90)
    expect(await offerFrontier(t.db, r2, [], at(1), lease)).toEqual([])
    expect(await getFrontierEntry(t.db, 'not-a-uuid')).toBeNull()
    expect(await getFrontierEntry(t.db, '00000000-0000-7000-8000-000000000000')).toBeNull()
  })

  test('complete stores validators (kept on 304) and schedules the recrawl; only the holder settles', async () => {
    seq++
    const r1 = await run()
    const [e] = await offerFrontier(t.db, r1, [offer('page')], T0, lease)
    const stranger = await run()
    await completeFrontier(
      t.db,
      e!.id,
      stranger,
      { notModified: false, etag: 'z', lastModified: null, contentSha256: null, recrawlDays: 1 },
      T0,
    )
    expect((await getFrontierEntry(t.db, e!.id))!.status).toBe('claimed')
    await completeFrontier(
      t.db,
      e!.id,
      r1,
      {
        notModified: false,
        etag: '"v1"',
        lastModified: 'Sat, 05 Dec 2026 00:00:00 GMT',
        contentSha256: 'abc',
        recrawlDays: 30,
      },
      T0,
    )
    expect(await getFrontierEntry(t.db, e!.id)).toMatchObject({
      status: 'done',
      etag: '"v1"',
      contentSha256: 'abc',
      leaseRunId: null,
      dueAt: at(30 * 24 * 60).toISOString(),
      lastFetchedAt: T0.toISOString(),
    })
    // Completing twice (a redelivered job) changes nothing: the lease is gone.
    await completeFrontier(
      t.db,
      e!.id,
      r1,
      {
        notModified: false,
        etag: 'other',
        lastModified: null,
        contentSha256: null,
        recrawlDays: 1,
      },
      at(5),
    )
    expect((await getFrontierEntry(t.db, e!.id))!.etag).toBe('"v1"')
    const r2 = await run()
    const [again] = await offerFrontier(t.db, r2, [offer('page')], at(30 * 24 * 60), lease)
    await completeFrontier(
      t.db,
      again!.id,
      r2,
      { notModified: true, etag: null, lastModified: null, contentSha256: null, recrawlDays: 7 },
      at(30 * 24 * 60),
    )
    expect(await getFrontierEntry(t.db, e!.id)).toMatchObject({
      etag: '"v1"',
      contentSha256: 'abc',
      dueAt: at(37 * 24 * 60).toISOString(),
    })
    await completeFrontier(
      t.db,
      'bad',
      r2,
      { notModified: true, etag: null, lastModified: null, contentSha256: null, recrawlDays: 7 },
      T0,
    )
  })

  test('retryable failures back off up to the attempt limit; permanent ones wait 30 days', async () => {
    seq++
    let now = T0
    const r0 = await run()
    const [e] = await offerFrontier(t.db, r0, [offer('flaky')], now, lease)
    let holder = r0
    for (let attempt = 1; attempt < FRONTIER_RULES.maxAttempts; attempt++) {
      await failFrontier(t.db, e!.id, holder, 'upstream_busy', true, now)
      const s = (await getFrontierEntry(t.db, e!.id))!
      expect(s).toMatchObject({
        status: 'queued',
        attempts: attempt,
        lastErrorCode: 'upstream_busy',
      })
      now = new Date(Date.parse(s.dueAt!))
      holder = await run()
      const [c] = await offerFrontier(t.db, holder, [offer('flaky')], now, lease)
      expect(c!.id).toBe(e!.id)
    }
    await failFrontier(t.db, e!.id, holder, 'upstream_busy', true, now)
    expect((await getFrontierEntry(t.db, e!.id))!.status).toBe('failed')
    await failFrontier(t.db, e!.id, holder, 'upstream_busy', true, now) // no lease: ignored
    await failFrontier(t.db, 'bad', holder, 'x', true, now)

    const r1 = await run()
    const [p] = await offerFrontier(t.db, r1, [offer('gone')], T0, lease)
    await failFrontier(t.db, p!.id, r1, 'not_found', false, T0)
    expect(await getFrontierEntry(t.db, p!.id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      dueAt: at(30 * 24 * 60).toISOString(),
    })
  })

  test('claimDue: leftovers of one origin and area, fair per host, limited', async () => {
    seq++
    const r1 = await run()
    const offers = [
      ...Array.from({ length: 6 }, (_, i) => offer(`a${i}`, 10 + i, 'a.example.vn')),
      ...Array.from({ length: 3 }, (_, i) => offer(`b${i}`, 5, 'b.example.vn')),
    ]
    const claimed = await offerFrontier(t.db, r1, offers, T0, { leaseMinutes: 60, perHost: 2 })
    expect(claimed.map((c) => c.url)).toEqual([
      'https://a.example.vn/a5',
      'https://a.example.vn/a4',
      'https://b.example.vn/b0',
      'https://b.example.vn/b1',
    ])
    const r2 = await run()
    const left = await claimDueFrontier(
      t.db,
      r2,
      { originSourceId: 'duckduckgo', areaId: `area-${seq}`, limit: 3 },
      at(1),
      { leaseMinutes: 60, perHost: 2 },
    )
    expect(left.map((c) => c.url)).toEqual([
      'https://a.example.vn/a3',
      'https://a.example.vn/a2',
      'https://b.example.vn/b2',
    ])
    expect(
      await claimDueFrontier(
        t.db,
        r2,
        { originSourceId: 'toplist', areaId: `area-${seq}`, limit: 3 },
        at(1),
        lease,
      ),
    ).toEqual([])
    // Expired leases come back.
    const r3 = await run()
    const back = await claimDueFrontier(
      t.db,
      r3,
      { originSourceId: 'duckduckgo', areaId: `area-${seq}`, limit: 50 },
      at(61),
      { leaseMinutes: 60, perHost: 50 },
    )
    expect(back).toHaveLength(9)
  })

  test('two workers offering the same URLs at once never both hold one', async () => {
    seq++
    const [a, b] = [await run(), await run()]
    const offers = Array.from({ length: 10 }, (_, i) => offer(`p${i}`, 50, `h${i % 3}.example.vn`))
    const [x, y] = await Promise.all([
      offerFrontier(t.db, a, offers, T0, lease),
      offerFrontier(t.db, b, offers, T0, lease),
    ])
    const ids = [...x, ...y].map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(10)
    const rows = await withCrawler(t.db, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from crawl_frontier where canonical_url like 'https://h_.example.vn/p%'`,
      ),
    )
    expect((rows as unknown as { rows: { n: number }[] }).rows[0]!.n).toBe(10)
  })
})
