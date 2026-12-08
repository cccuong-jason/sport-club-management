import { sql } from 'drizzle-orm'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CrawlItemsError,
  diffCrawlItems,
  listCrawlItemEvents,
  listCrawlSourceItems,
  reconcileCrawlItems,
  syncCrawlSources,
  withCrawler,
  type CrawlItemStatus,
  type CrawlSourceDefinition,
} from '../src/crawler'
import { withClub } from '../src/db/client'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

/*
 * The dataset item ledger (ADR 0036) on a real Postgres (PGlite): transitions and their
 * append-only log, stale versions, dry runs, concurrent reconciles, roles, RLS and grants.
 */

let t: TestDb

const def = (id: string): CrawlSourceDefinition => ({
  id,
  adapter: 'osm_extract',
  candidateSource: 'osm',
  description: '',
  baseUrl: 'https://download.example.org/vietnam-latest.osm.pbf',
  allowedPaths: [],
  rateLimitMs: 60_000,
  robotsPolicy: 'dataset_download',
  enabled: true,
  granularity: 'area',
  cellSizeKm: null,
  recrawlDays: 7,
  priority: 60,
  settings: {},
})

beforeAll(async () => {
  t = await createTestDb()
  await syncCrawlSources(t.db, [def('osm_extract'), def('osm_extract_b')])
}, 120_000)
afterAll(async () => {
  await t.close()
})

const RUN = '0193a0a0-0000-7000-8000-000000000001'
const V1 = '2026-12-01T21:00:00.000Z'
const V2 = '2026-12-08T21:00:00.000Z'
const V3 = '2026-12-15T21:00:00.000Z'
const now = new Date('2026-12-09T03:00:00.000Z')

const reconcile = (areaId: string, version: string, refs: string[], over = {}) =>
  reconcileCrawlItems(t.db, {
    sourceId: 'osm_extract',
    areaId,
    version,
    runId: RUN,
    now,
    refs,
    commit: true,
    ...over,
  })

describe('diffCrawlItems', () => {
  test('first seen, seen again, not seen, unchanged', () => {
    const prev = new Map<string, CrawlItemStatus>([
      ['way/1', 'present'],
      ['way/2', 'present'],
      ['way/3', 'not_seen'],
      ['way/4', 'not_seen'],
    ])
    expect(diffCrawlItems(prev, ['way/1', 'way/3', 'way/9', 'way/9'])).toEqual({
      firstSeen: ['way/9'],
      seenAgain: ['way/3'],
      notSeen: ['way/2'],
      unchanged: 1,
    })
  })

  test('property: the diff partitions the refs and the previously present items', () => {
    const ref = fc.integer({ min: 1, max: 40 }).map((n) => `way/${n}`)
    fc.assert(
      fc.property(
        fc.dictionary(ref, fc.constantFrom<CrawlItemStatus>('present', 'not_seen')),
        fc.array(ref, { maxLength: 40 }),
        (prevObj, refs) => {
          const prev = new Map(Object.entries(prevObj))
          const d = diffCrawlItems(prev, refs)
          const listed = new Set(refs)
          expect(d.firstSeen.length + d.seenAgain.length + d.unchanged).toBe(listed.size)
          for (const r of d.firstSeen) expect(prev.has(r)).toBe(false)
          for (const r of d.seenAgain) expect(prev.get(r)).toBe('not_seen')
          for (const r of d.notSeen) {
            expect(prev.get(r)).toBe('present')
            expect(listed.has(r)).toBe(false)
          }
          const present = [...prev].filter(([r, s]) => s === 'present' && !listed.has(r))
          expect(d.notSeen).toHaveLength(present.length)
          for (const list of [d.firstSeen, d.seenAgain, d.notSeen]) {
            expect(list).toEqual([...list].sort())
          }
        },
      ),
    )
  })
})

describe('reconcileCrawlItems', () => {
  test('records transitions in the projection and the log; never deletes', async () => {
    const a = 'area-transitions'
    expect(await reconcile(a, V1, ['way/1', 'way/2', 'node/3'])).toEqual({
      firstSeen: ['node/3', 'way/1', 'way/2'],
      seenAgain: [],
      notSeen: [],
      unchanged: 0,
      stale: false,
    })
    expect(await reconcile(a, V2, ['way/1', 'node/4'])).toMatchObject({
      firstSeen: ['node/4'],
      notSeen: ['node/3', 'way/2'],
      unchanged: 1,
    })
    expect(await reconcile(a, V3, ['way/1', 'way/2', 'node/4'])).toMatchObject({
      firstSeen: [],
      seenAgain: ['way/2'],
      notSeen: [],
      unchanged: 2,
    })
    const items = await listCrawlSourceItems(t.db, 'osm_extract', a)
    expect(items.map((i) => [i.itemRef, i.status, i.notSeenSince !== null])).toEqual([
      ['node/3', 'not_seen', true],
      ['node/4', 'present', false],
      ['way/1', 'present', false],
      ['way/2', 'present', false],
    ])
    expect(items.find((i) => i.itemRef === 'node/3')!.version).toBe(V2)
    expect(items.find((i) => i.itemRef === 'way/1')!.version).toBe(V3)
    const events = await listCrawlItemEvents(t.db, 'osm_extract', a)
    expect(events.map((e) => `${e.event}:${e.itemRef}`)).toEqual([
      'first_seen:node/3',
      'first_seen:way/1',
      'first_seen:way/2',
      'first_seen:node/4',
      'not_seen:node/3',
      'not_seen:way/2',
      'seen_again:way/2',
    ])
    expect(events.every((e) => e.runId === RUN)).toBe(true)
  })

  test('the same version twice is a no-op; an older version is stale and changes nothing', async () => {
    const a = 'area-stale'
    await reconcile(a, V2, ['way/1', 'way/2'])
    expect(await reconcile(a, V2, ['way/1', 'way/2'])).toMatchObject({ unchanged: 2, stale: false })
    expect(await reconcile(a, V1, ['way/9'])).toEqual({
      firstSeen: [],
      seenAgain: [],
      notSeen: [],
      unchanged: 0,
      stale: true,
    })
    expect((await listCrawlSourceItems(t.db, 'osm_extract', a)).map((i) => i.itemRef)).toEqual([
      'way/1',
      'way/2',
    ])
    expect(await listCrawlItemEvents(t.db, 'osm_extract', a)).toHaveLength(2)
  })

  test('commit=false (dry runs) computes the diff and writes nothing', async () => {
    const a = 'area-dry'
    expect(await reconcile(a, V1, ['way/1'], { commit: false })).toMatchObject({
      firstSeen: ['way/1'],
    })
    expect(await listCrawlSourceItems(t.db, 'osm_extract', a)).toEqual([])
    expect(await listCrawlItemEvents(t.db, 'osm_extract', a)).toEqual([])
  })

  test('sources and areas are separate ledgers', async () => {
    await reconcile('area-sep', V1, ['way/1'])
    await reconcileCrawlItems(t.db, {
      sourceId: 'osm_extract_b',
      areaId: 'area-sep',
      version: V1,
      runId: null,
      now,
      refs: [],
      commit: true,
    })
    await reconcile('area-sep-2', V1, [])
    expect(await listCrawlSourceItems(t.db, 'osm_extract', 'area-sep')).toHaveLength(1)
    expect(await listCrawlSourceItems(t.db, 'osm_extract_b', 'area-sep')).toEqual([])
  })

  test('large lists are written in batches', async () => {
    const refs = Array.from({ length: 1_203 }, (_, i) => `node/${i + 1}`)
    expect((await reconcile('area-large', V1, refs)).firstSeen).toHaveLength(1_203)
    expect((await reconcile('area-large', V2, refs.slice(0, 3))).notSeen).toHaveLength(1_200)
    const items = await listCrawlSourceItems(t.db, 'osm_extract', 'area-large')
    expect(items.filter((i) => i.status === 'not_seen')).toHaveLength(1_200)
  })

  test('two reconciles of one source and area at once are serialised', async () => {
    const a = 'area-race'
    const [x, y] = await Promise.all([
      reconcile(a, V1, ['way/1', 'way/2']),
      reconcile(a, V1, ['way/1', 'way/2']),
    ])
    expect([x.firstSeen.length, y.firstSeen.length].sort()).toEqual([0, 2])
    expect(await listCrawlItemEvents(t.db, 'osm_extract', a)).toHaveLength(2)
  })

  test('refuses bad input; a run id that is not a uuid is not stored', async () => {
    await expect(reconcile('area-bad', 'not a date', [])).rejects.toBeInstanceOf(CrawlItemsError)
    await expect(reconcile('area-bad', V1, [''])).rejects.toMatchObject({ code: 'invalid_ref' })
    await expect(reconcile('area-bad', V1, ['x'.repeat(201)])).rejects.toMatchObject({
      code: 'invalid_ref',
    })
    await reconcile('area-bad', V1, ['way/1'], { runId: 'cli-run' })
    expect((await listCrawlItemEvents(t.db, 'osm_extract', 'area-bad'))[0]!.runId).toBeNull()
  })
})

describe('roles, RLS and constraints', () => {
  async function denied(p: Promise<unknown>, what: string) {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    )
    expect(err, `${what} should be denied`).toBeInstanceOf(Error)
    const cause = (err as Error & { cause?: Error }).cause
    expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
  }

  test('scm_app cannot read or write the ledger', async () => {
    const admin = await seedUser(t, 'Items Role Admin')
    const club = await seedClub(t, 'Items Role Club', admin)
    const asApp = (q: string) =>
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) => tx.execute(sql.raw(q)))
    await denied(asApp('select count(*) from crawl_source_items'), 'select items')
    await denied(asApp('select count(*) from crawl_item_events'), 'select events')
    await denied(
      asApp(
        `insert into crawl_item_events (id, source_id, area_id, item_ref, event, version) values (gen_random_uuid(), 'osm_extract', 'a', 'way/1', 'first_seen', now())`,
      ),
      'insert events',
    )
  })

  test('the event log is append-only for scm_crawler; items are never deleted', async () => {
    await reconcile('area-append', V1, ['way/1'])
    await denied(
      withCrawler(t.db, (tx) => tx.execute(sql`update crawl_item_events set event = 'not_seen'`)),
      'update events',
    )
    await denied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_item_events`)),
      'delete events',
    )
    await denied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_source_items`)),
      'delete items',
    )
  })

  test('RLS is enabled and forced on both tables', async () => {
    const r = await t.raw.execute(
      sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('crawl_source_items', 'crawl_item_events')`,
    )
    const rows = (
      r as unknown as { rows: { relrowsecurity: boolean; relforcerowsecurity: boolean }[] }
    ).rows
    expect(rows).toHaveLength(2)
    expect(rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true)
  })

  test('the database refuses bad rows', async () => {
    const bad = [
      sql`insert into crawl_source_items (source_id, area_id, item_ref, status, version, first_seen_at, last_seen_at) values ('osm_extract', 'a', 'way/1', 'gone', now(), now(), now())`,
      sql`insert into crawl_source_items (source_id, area_id, item_ref, status, version, first_seen_at, last_seen_at) values ('osm_extract', 'a', 'way/1', 'not_seen', now(), now(), now())`,
      sql`insert into crawl_source_items (source_id, area_id, item_ref, version, first_seen_at, last_seen_at, not_seen_since) values ('osm_extract', 'a', 'way/1', now(), now(), now(), now())`,
      sql`insert into crawl_source_items (source_id, area_id, item_ref, version, first_seen_at, last_seen_at) values ('osm_extract', 'a', '', now(), now(), now())`,
      sql`insert into crawl_source_items (source_id, area_id, item_ref, version, first_seen_at, last_seen_at) values ('nope', 'a', 'way/1', now(), now(), now())`,
      sql`insert into crawl_item_events (id, source_id, area_id, item_ref, event, version) values (gen_random_uuid(), 'osm_extract', 'a', 'way/1', 'deleted', now())`,
      sql`insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms, robots_policy) values ('x_src', 'osm_extract', 'osm', 1000, 'ignore')`,
    ]
    for (const q of bad) {
      const err = await withCrawler(t.db, (tx) => tx.execute(q)).catch((e: unknown) => e)
      expect(err, String(q.queryChunks.map(String).join(''))).toBeInstanceOf(Error)
    }
  })

  test('the new adapters and the dataset_download policy are accepted', async () => {
    await syncCrawlSources(t.db, [
      { ...def('cc_test'), adapter: 'commoncrawl', candidateSource: 'web_page' },
    ])
    const r = await withCrawler(t.db, (tx) =>
      tx.execute(sql`select adapter, robots_policy from crawl_sources where id = 'cc_test'`),
    )
    expect((r as unknown as { rows: unknown[] }).rows).toEqual([
      { adapter: 'commoncrawl', robots_policy: 'dataset_download' },
    ])
  })
})
