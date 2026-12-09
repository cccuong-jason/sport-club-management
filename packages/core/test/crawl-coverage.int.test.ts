import fc from 'fast-check'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { VenueCandidate } from '@scm/contract'
import {
  adaptCrawlCell,
  adaptFrontierEntry,
  claimCrawlCells,
  completeFrontier,
  createCrawlRun,
  finishCrawlCell,
  getCrawlCell,
  getFrontierEntry,
  offerFrontier,
  setCrawlSourceEnabled,
  syncCrawlSources,
  withCrawler,
  type CrawlSourceDefinition,
} from '../src/crawler'
import {
  aggregateCoverage,
  ChangeInputError,
  CRAWL_COVERAGE_TABLES,
  getCoverageReport,
  listCoverageAggregates,
  listCrawlChanges,
  listSocialTargets,
  listSocialTargetsForOperator,
  recordRefStates,
  recrawlBounds,
  refreshCoverage,
  setSocialTargetEnabled,
  sourceLabeler,
  SocialTargetError,
  syncSocialTargets,
  type CoverageClassifier,
  type SocialTargetDefinition,
  type VenueCoverage,
} from '../src/crawl-coverage'
import { withClub } from '../src/db/client'
import { venueCoverage, venueCoverageSources } from '../src/db/crawl-coverage-schema'
import { venueFacts, venueSources, venues } from '../src/db/venue-schema'
import { withOpsRole } from '../src/ops/repository/tx'
import { withSocialRole } from '../src/social'
import { mergeInTx, splitVenueMerge } from '../src/venue-resolution/repository/merges'
import { ingestCandidate } from '../src/venue-truth/repository/ingest'
import { withVenueWriter, type VenueActor } from '../src/venue-truth/repository/tx'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

/*
 * ADR 0036 on a real Postgres (PGlite): roles and RLS of the new tables, social targets in the
 * registry, change detection (baseline, diffs, hints, replays, stale and concurrent
 * observations), the adaptive schedule on the Postgres stores, and the coverage projection
 * (refresh, idempotency, reports, and the SQL aggregates against the pure reference).
 */

let t: TestDb
const service: VenueActor = { kind: 'service', id: 'coverage-test' }

function def(id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition {
  return {
    id,
    adapter: 'stub',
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

beforeAll(async () => {
  t = await createTestDb()
  await syncCrawlSources(t.db, [
    def('web_page', { adapter: 'web_page' }),
    def('osm', { adapter: 'osm', candidateSource: 'osm', recrawlDays: 7 }),
    def('thegioithethao', {
      adapter: 'directory',
      candidateSource: 'directory_site',
      baseUrl: 'https://thegioithethao.vn',
    }),
    def('facebook_page', { candidateSource: 'facebook_page' }),
    def('tiktok', { candidateSource: 'tiktok' }),
  ])
}, 120_000)
afterAll(async () => {
  await t.close()
})

const T0 = new Date('2026-12-08T01:00:00.000Z')
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000)
const SHA = (n: number) => n.toString(16).padStart(64, '0')

async function newRun(sourceId = 'thegioithethao') {
  return (
    await createCrawlRun(t.db, {
      areaId: 'ho-chi-minh',
      source: sourceId === 'osm' ? 'osm' : 'directory_site',
      sourceId,
      trigger: 'cli',
      dryRun: false,
      maxPages: 100,
      maxLlmTokens: 0,
      deadlineAt: new Date(Date.now() + 3_600_000),
    })
  ).id
}

async function expectDenied(p: Promise<unknown>, what: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, `${what} should be denied`).toBeInstanceOf(Error)
  const cause = (err as Error & { cause?: Error }).cause
  expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
}

// ---- roles -------------------------------------------------------------------------------

describe('roles and RLS', () => {
  test('scm_app gets nothing on the new tables', async () => {
    const admin = await seedUser(t, 'Coverage Role Admin')
    const club = await seedClub(t, 'Coverage Role Club', admin)
    for (const table of CRAWL_COVERAGE_TABLES) {
      await expectDenied(
        withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
          tx.execute(sql.raw(`select count(*) from ${table}`)),
        ),
        table,
      )
    }
  })

  test('change events are append-only for the crawler', async () => {
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`update crawl_change_events set kind = kind`)),
      'update events',
    )
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_change_events`)),
      'delete events',
    )
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`delete from crawl_ref_state`)),
      'delete state',
    )
  })

  test('the crawler cannot touch coverage; the ops reader cannot write it', async () => {
    await expectDenied(
      withCrawler(t.db, (tx) => tx.execute(sql`select count(*) from coverage_stats`)),
      'crawler reads coverage',
    )
    await expectDenied(
      withOpsRole(t.db, 'scm_ops_reader', (tx) => tx.execute(sql`delete from coverage_stats`)),
      'ops deletes coverage',
    )
    await expectDenied(
      withOpsRole(t.db, 'scm_ops_reader', (tx) =>
        tx.execute(sql`select count(*) from venue_coverage`),
      ),
      'ops reads per-venue rows',
    )
    await expectDenied(
      withOpsRole(t.db, 'scm_ops_reader', (tx) =>
        tx.execute(sql`select count(*) from crawl_ref_state`),
      ),
      'ops reads ref state',
    )
  })

  test('the social operator may flip `enabled` only', async () => {
    await syncSocialTargets(t.db, [target('role-page', 'fb_page', 'rolepage')])
    await expectDenied(
      withSocialRole(t.db, 'scm_social_operator', (tx) =>
        tx.execute(sql`update crawl_social_targets set ref = 'other' where id = 'role-page'`),
      ),
      'update ref',
    )
    await expectDenied(
      withSocialRole(t.db, 'scm_social_operator', (tx) =>
        tx.execute(sql`delete from crawl_social_targets`),
      ),
      'delete target',
    )
    await expectDenied(
      withSocialRole(t.db, 'scm_social_operator', (tx) =>
        tx.execute(sql`update crawl_sources set enabled = false`),
      ),
      'update sources',
    )
  })
})

// ---- social targets ------------------------------------------------------------------------

function target(
  id: string,
  kind: SocialTargetDefinition['kind'],
  ref: string,
  over: Partial<SocialTargetDefinition> = {},
): SocialTargetDefinition {
  return {
    id,
    platform: kind.startsWith('fb') ? 'facebook' : 'tiktok',
    kind,
    ref,
    areaId: 'ho-chi-minh',
    revisitHours: null,
    enabled: true,
    ...over,
  }
}

describe('social targets in the registry', () => {
  test('the seed is copied in; the operator switch survives a later sync', async () => {
    const first = await syncSocialTargets(t.db, [
      target('grp-q7', 'fb_group', '123456789'),
      target('tt-san', 'tiktok_profile', 'sanbong'),
    ])
    expect(first).toEqual({ inserted: 2, updated: 0 })
    const off = await setSocialTargetEnabled(t.db, 'grp-q7', false)
    expect(off).toMatchObject({ id: 'grp-q7', enabled: false, sourceEnabled: true })
    const second = await syncSocialTargets(t.db, [
      target('grp-q7', 'fb_group', '123456789', { revisitHours: 48, areaId: 'ha-noi' }),
    ])
    expect(second).toEqual({ inserted: 0, updated: 1 })
    const rows = await listSocialTargets(t.db)
    expect(rows.find((r) => r.id === 'grp-q7')).toMatchObject({
      enabled: false,
      revisitHours: 48,
      areaId: 'ha-noi',
      sourceId: 'facebook_page',
    })
    // Not in the latest seed: kept.
    expect(rows.some((r) => r.id === 'tt-san')).toBe(true)
  })

  test('active targets: enabled rows of enabled sources', async () => {
    await syncSocialTargets(t.db, [target('tt-active', 'tiktok_search', 'san bong q7')])
    let active = (await listSocialTargets(t.db, { activeOnly: true })).map((r) => r.id)
    expect(active).toContain('tt-active')
    expect(active).not.toContain('grp-q7')
    await setCrawlSourceEnabled(t.db, 'tiktok', false)
    active = (await listSocialTargets(t.db, { activeOnly: true })).map((r) => r.id)
    expect(active.some((id) => id.startsWith('tt-'))).toBe(false)
    const op = await listSocialTargetsForOperator(t.db)
    expect(op.find((r) => r.id === 'tt-active')).toMatchObject({
      enabled: true,
      sourceEnabled: false,
    })
    await setCrawlSourceEnabled(t.db, 'tiktok', true)
  })

  test('one target per platform object; a platform without a registry row fails', async () => {
    await expect(
      syncSocialTargets(t.db, [target('grp-dup', 'fb_group', '123456789')]),
    ).rejects.toMatchObject({ code: 'social_target_conflict' })
    // Same ref with another case is the same object.
    await expect(
      syncSocialTargets(t.db, [target('tt-dup', 'tiktok_profile', 'SanBong')]),
    ).rejects.toBeInstanceOf(SocialTargetError)
    // A group and a page may share a name.
    await syncSocialTargets(t.db, [target('page-123', 'fb_page', '123456789')])
    const bare = await createTestDb()
    try {
      await expect(
        syncSocialTargets(bare.db, [target('x', 'fb_page', 'abc')]),
      ).rejects.toMatchObject({ code: 'social_source_missing' })
      expect(await syncSocialTargets(bare.db, [])).toEqual({ inserted: 0, updated: 0 })
    } finally {
      await bare.close()
    }
  })

  test('the database refuses malformed targets', async () => {
    const insert = (values: string) =>
      withCrawler(t.db, (tx) =>
        tx.execute(
          sql.raw(`insert into crawl_social_targets (id, source_id, platform, kind, ref, area_id)
            values ${values}`),
        ),
      )
    await expect(
      insert(`('bad-kind', 'tiktok', 'tiktok', 'fb_page', 'abc', 'a')`),
    ).rejects.toThrow()
    await expect(
      insert(`('Bad_Id', 'tiktok', 'tiktok', 'tiktok_profile', 'abc', 'a')`),
    ).rejects.toThrow()
    await expect(
      insert(`('two-lines', 'tiktok', 'tiktok', 'tiktok_search', E'a\\nb', 'a')`),
    ).rejects.toThrow()
    await expect(
      insert(`('no-source', 'nope', 'tiktok', 'tiktok_search', 'ab', 'a')`),
    ).rejects.toThrow()
  })

  test('unknown or malformed ids switch nothing', async () => {
    expect(await setSocialTargetEnabled(t.db, 'nope', true)).toBeNull()
    expect(await setSocialTargetEnabled(t.db, 'Bad Id', true)).toBeNull()
  })
})

// ---- change detection ----------------------------------------------------------------------

const REF = 'https://thegioithethao.vn/san-a-f-1'
const price = (amountVnd: number) => ({
  pitchType: '7' as const,
  dayType: 'weekday' as const,
  from: '17:00',
  to: '22:00',
  amountVnd,
  unit: 'hour' as const,
})

function candidate(
  ref: string,
  facts: { price?: number; phone?: string; status?: 'open' | 'closed'; statusConfidence?: number },
  source: VenueCandidate['source'] = 'directory_site',
): VenueCandidate {
  const meta = {
    source,
    sourceRef: ref,
    observedAt: T0.toISOString(),
    fetchedAt: T0.toISOString(),
    evidenceKey: null,
    extractor: 'rules-v2',
    extractorConfidence: 0.6,
  }
  const observations: VenueCandidate['observations'] = [{ ...meta, field: 'name', value: 'San A' }]
  if (facts.price !== undefined)
    observations.push({ ...meta, field: 'price', value: price(facts.price) })
  if (facts.phone) observations.push({ ...meta, field: 'phone', value: facts.phone })
  if (facts.status)
    observations.push({
      ...meta,
      field: 'status',
      value: facts.status,
      extractorConfidence: facts.statusConfidence ?? 0.6,
    })
  return { source, sourceRef: ref, fetchedAt: T0.toISOString(), observations }
}

describe('recordRefStates', () => {
  const record = (runId: string, sha: number, when: Date, candidates: VenueCandidate[]) =>
    recordRefStates(t.db, {
      runId,
      sourceId: 'thegioithethao',
      areaId: 'ho-chi-minh',
      unitKey: null,
      frontierId: null,
      snapshotSha256: SHA(sha),
      observedAt: when.toISOString(),
      candidates,
    })

  test('baseline, unchanged, a price change, an omitted field, a replay and a stale read', async () => {
    const r1 = await newRun()
    expect(
      await record(r1, 1, at(0), [candidate(REF, { price: 300_000, phone: '+84900100009' })]),
    ).toMatchObject({
      firstSeen: 1,
      compared: 0,
      events: 0,
    })
    const r2 = await newRun()
    expect(
      await record(r2, 2, at(1), [candidate(REF, { price: 300_000, phone: '+84900100009' })]),
    ).toMatchObject({
      compared: 1,
      events: 0,
    })
    const r3 = await newRun()
    const changed = await record(r3, 3, at(2), [
      candidate(REF, { price: 350_000, phone: '+84900100009' }),
    ])
    expect(changed).toMatchObject({ compared: 1, events: 1, byKind: { price_changed: 1 } })
    // A retried job (same run and document): nothing twice.
    expect(await record(r3, 3, at(2), [candidate(REF, { price: 350_000 })])).toMatchObject({
      replayed: 1,
      events: 0,
    })
    // The phone is omitted this time: not a change, and the stored phone is kept.
    const r4 = await newRun()
    expect(await record(r4, 4, at(3), [candidate(REF, { price: 350_000 })])).toMatchObject({
      events: 0,
    })
    const r5 = await newRun()
    expect(
      await record(r5, 5, at(4), [candidate(REF, { price: 350_000, phone: '+84900200009' })]),
    ).toMatchObject({ events: 1, byKind: { phone_changed: 1 } })
    // An older document processed late changes nothing.
    const r6 = await newRun()
    expect(await record(r6, 6, at(0.5), [candidate(REF, { price: 100_000 })])).toMatchObject({
      stale: 1,
      events: 0,
    })

    const [state] = await withCrawler(t.db, (tx) =>
      tx.execute(sql`select change_count, tracked from crawl_ref_state where source_ref = ${REF}`),
    ).then((r) => (r as unknown as { rows: { change_count: number; tracked: unknown }[] }).rows)
    expect(state!.change_count).toBe(2)

    const page = await listCrawlChanges(t.db, { sourceId: 'thegioithethao', limit: 10 })
    expect(page.items.map((i) => i.kind)).toEqual(['phone_changed', 'price_changed'])
    expect(page.items[1]).toMatchObject({
      sourceRef: REF,
      before: [price(300_000)],
      after: [price(350_000)],
      areaId: 'ho-chi-minh',
    })
  })

  test('closure and opening hints', async () => {
    const ref = 'https://www.facebook.com/groups/111/posts/1'
    const r1 = await newRun()
    const first = await record(r1, 11, at(0), [
      candidate(ref, { status: 'closed', statusConfidence: 0.3 }, 'facebook_page'),
    ])
    expect(first).toMatchObject({ firstSeen: 1, events: 1, byKind: { closure_hint: 1 } })
    const r2 = await newRun()
    expect(
      await record(r2, 12, at(1), [
        candidate(ref, { status: 'open', statusConfidence: 0.6 }, 'facebook_page'),
      ]),
    ).toMatchObject({ events: 1, byKind: { opening_hint: 1 } })
    // A directory's default "open" on first sight is not news.
    const r3 = await newRun()
    expect(
      await record(r3, 13, at(1), [
        candidate('https://x.vn/1', { status: 'open', statusConfidence: 0.6 }),
      ]),
    ).toMatchObject({ firstSeen: 1, events: 0 })
    // Opening news on a new post is.
    expect(
      await record(r3, 14, at(1), [
        candidate(
          'https://www.facebook.com/sanb/posts/2',
          { status: 'open', statusConfidence: 0.3 },
          'facebook_page',
        ),
      ]),
    ).toMatchObject({ events: 1, byKind: { opening_hint: 1 } })
  })

  test('several references in one document are read in key order', async () => {
    const r = await newRun()
    const refs = ['https://x.vn/z', 'https://x.vn/a', 'https://x.vn/m']
    const first = await record(
      r,
      41,
      at(0),
      refs.map((ref) => candidate(ref, { price: 1 })),
    )
    expect(first).toMatchObject({ firstSeen: 3 })
    const r2 = await newRun()
    const again = await record(
      r2,
      42,
      at(1),
      [...refs].reverse().map((ref) => candidate(ref, { price: 2 })),
    )
    expect(again).toMatchObject({ compared: 3, events: 3, byKind: { price_changed: 3 } })
  })

  test('a page listing one venue twice is one statement; non-crawler sources are ignored', async () => {
    const r = await newRun()
    const out = await record(r, 21, at(0), [
      candidate('https://x.vn/dup', { price: 1 }),
      candidate('https://x.vn/dup', { phone: '+84900100001' }),
      candidate('owner-1', { price: 2 }, 'owner'),
    ])
    expect(out).toMatchObject({ firstSeen: 1, compared: 0 })
    expect(await record(r, 21, at(0), [])).toMatchObject({ firstSeen: 0, compared: 0 })
  })

  test('two runs reading a new reference at once: one baseline, one comparison', async () => {
    const ref = 'https://x.vn/race'
    const [a, b] = [await newRun(), await newRun()]
    const results = await Promise.all([
      record(a, 31, at(0), [candidate(ref, { price: 100 })]),
      record(b, 32, at(0), [candidate(ref, { price: 200 })]),
    ])
    expect(results.map((r) => r.firstSeen).sort()).toEqual([0, 1])
    expect(results.reduce((n, r) => n + r.compared, 0)).toBe(1)
    expect(results.reduce((n, r) => n + r.events, 0)).toBe(1)
  })

  test('input is validated', async () => {
    const base = {
      runId: await newRun(),
      sourceId: 'thegioithethao',
      areaId: null,
      unitKey: null,
      frontierId: null,
      snapshotSha256: SHA(1),
      observedAt: T0.toISOString(),
      candidates: [],
    }
    for (const bad of [
      { snapshotSha256: 'x' },
      { runId: 'x' },
      { sourceId: 'Bad' },
      { observedAt: 'never' },
      { frontierId: 'x' },
    ]) {
      await expect(recordRefStates(t.db, { ...base, ...bad })).rejects.toBeInstanceOf(
        ChangeInputError,
      )
    }
  })

  test('listing: filters, cursor pages, bad cursor', async () => {
    const all = await listCrawlChanges(t.db, { limit: 200 })
    expect(all.items.length).toBeGreaterThanOrEqual(5)
    const first = await listCrawlChanges(t.db, { limit: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.next).toBe(first.items[1]!.id)
    const second = await listCrawlChanges(t.db, { limit: 2, before: first.next! })
    expect(second.items[0]!.id < first.items[1]!.id).toBe(true)
    const hints = await listCrawlChanges(t.db, { kind: 'opening_hint', limit: 50 })
    expect(hints.items.every((i) => i.kind === 'opening_hint')).toBe(true)
    expect(await listCrawlChanges(t.db, { limit: 5, before: 'nope' })).toEqual({
      items: [],
      next: null,
    })
  })
})

// ---- adaptive schedule on Postgres ----------------------------------------------------------

describe('adaptive schedule (Postgres stores)', () => {
  const B = recrawlBounds(30)
  const opts = { leaseMinutes: 60, perHost: 20 }
  const offer = (path: string) => ({
    url: `https://adapt.vn/${path}`,
    canonicalUrl: `https://adapt.vn/${path}`,
    host: 'adapt.vn',
    sourceId: 'web_page',
    originSourceId: 'web_page',
    areaId: 'ho-chi-minh',
    priority: 50,
  })
  const done = {
    notModified: false,
    etag: null,
    lastModified: null,
    contentSha256: 'a',
    recrawlDays: 30,
  }

  test('a page: adapt once per run, priority up on change, complete uses the interval', async () => {
    const r1 = await newRun('osm')
    const [e] = await offerFrontier(t.db, r1, [offer('p1')], at(0), opts)
    expect(await adaptFrontierEntry(t.db, e!.id, r1, true, B, at(0))).toBe(false) // never fetched
    await completeFrontier(t.db, e!.id, r1, done, at(0))
    expect(await adaptFrontierEntry(t.db, e!.id, r1, false, B, at(0))).toBe(true)
    let row = (await getFrontierEntry(t.db, e!.id))!
    expect(row).toMatchObject({
      recrawlHours: 1080,
      unchangedStreak: 1,
      adaptedRunId: r1,
      priority: 50,
    })
    expect(row.dueAt).toBe(at(1080).toISOString())
    // The same run then sees a change: upgraded from the remembered interval.
    expect(await adaptFrontierEntry(t.db, e!.id, r1, true, B, at(0))).toBe(true)
    row = (await getFrontierEntry(t.db, e!.id))!
    expect(row).toMatchObject({
      recrawlHours: 360,
      changeCount: 1,
      adaptChanged: true,
      priority: 60,
    })
    expect(row.lastChangedAt).toBe(at(0).toISOString())
    // Repeats are no-ops.
    expect(await adaptFrontierEntry(t.db, e!.id, r1, true, B, at(0))).toBe(true)
    expect((await getFrontierEntry(t.db, e!.id))!.changeCount).toBe(1)
    // The next fetch is due after 360 h and completes with it.
    const r2 = await newRun('osm')
    const [again] = await offerFrontier(t.db, r2, [offer('p1')], at(360), opts)
    expect(again?.id).toBe(e!.id)
    expect(await adaptFrontierEntry(t.db, e!.id, r1, true, B, at(360))).toBe(false) // r2 holds it
    await completeFrontier(t.db, e!.id, r2, done, at(360))
    expect((await getFrontierEntry(t.db, e!.id))!.dueAt).toBe(at(720).toISOString())
    expect(await adaptFrontierEntry(t.db, 'not-a-uuid', r2, true, B, at(0))).toBe(false)
    expect(
      await adaptFrontierEntry(t.db, '00000000-0000-4000-8000-000000000000', r2, true, B, at(0)),
    ).toBe(false)
  })

  test('a unit: adapting while running keeps the interval for finish', async () => {
    const r1 = await newRun('osm')
    await claimCrawlCells(t.db, r1, 'ho-chi-minh', 'osm', ['area'], at(0), {
      leaseMinutes: 60,
      force: false,
    })
    expect(await adaptCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area', r1, true, B, at(0))).toBe(true)
    await finishCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area', r1, at(1), 30)
    let c = (await getCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area'))!
    expect(c).toMatchObject({ recrawlHours: 360, status: 'done', changeCount: 1 })
    expect(c.dueAt).toBe(at(361).toISOString())
    const r2 = await newRun('osm')
    expect(await adaptCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area', r2, false, B, at(2))).toBe(
      false,
    )
    await claimCrawlCells(t.db, r2, 'ho-chi-minh', 'osm', ['area'], at(400), {
      leaseMinutes: 60,
      force: false,
    })
    await finishCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area', r2, at(401), 30)
    expect(await adaptCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area', r2, false, B, at(402))).toBe(
      true,
    )
    c = (await getCrawlCell(t.db, 'ho-chi-minh', 'osm', 'area'))!
    expect(c).toMatchObject({ recrawlHours: 540, unchangedStreak: 1 })
    expect(c.dueAt).toBe(at(401 + 540).toISOString())
  })
})

// ---- coverage -----------------------------------------------------------------------------

const classifier: CoverageClassifier = {
  provinceOf({ address, location }) {
    if (address?.includes('Ha Noi')) return { provinceId: 'ha-noi', basis: 'address' }
    if (address?.includes('HCM')) return { provinceId: 'ho-chi-minh', basis: 'address' }
    if (location)
      return { provinceId: location.lat > 16 ? 'ha-noi' : 'ho-chi-minh', basis: 'location' }
    return null
  },
  labelOf: sourceLabeler({ 'thegioithethao.vn': 'thegioithethao' }),
}

function venueCandidate(
  source: VenueCandidate['source'],
  ref: string,
  name: string,
  facts: {
    lat?: number
    lng?: number
    accuracyM?: number | null
    address?: string
    phone?: string
    price?: number
    hours?: boolean
    photo?: string
  },
): VenueCandidate {
  const meta = {
    source,
    sourceRef: ref,
    observedAt: T0.toISOString(),
    fetchedAt: T0.toISOString(),
    evidenceKey: null,
    extractor: 'test',
    extractorConfidence: 0.9,
  }
  const o: VenueCandidate['observations'] = [{ ...meta, field: 'name', value: name }]
  if (facts.lat !== undefined)
    o.push({
      ...meta,
      field: 'location',
      value: { lat: facts.lat, lng: facts.lng!, accuracyM: facts.accuracyM ?? null },
    })
  if (facts.address) o.push({ ...meta, field: 'address', value: facts.address })
  if (facts.phone) o.push({ ...meta, field: 'phone', value: facts.phone })
  if (facts.price) o.push({ ...meta, field: 'price', value: price(facts.price) })
  if (facts.hours)
    o.push({
      ...meta,
      field: 'opening_hours',
      value: [{ days: [1, 2, 3], open: '06:00', close: '22:00' }],
    })
  if (facts.photo) o.push({ ...meta, field: 'photo', value: facts.photo })
  return { source, sourceRef: ref, fetchedAt: T0.toISOString(), observations: o }
}

async function readRows(db: TestDb): Promise<VenueCoverage[]> {
  const rows = await db.raw.select().from(venueCoverage)
  const sources = await db.raw.select().from(venueCoverageSources)
  return rows.map((r) => ({
    venueId: r.venueId,
    provinceId: r.provinceId,
    provinceBasis: r.provinceBasis as VenueCoverage['provinceBasis'],
    hasPrice: r.hasPrice,
    hasPhone: r.hasPhone,
    hasZalo: r.hasZalo,
    locationPrecision: r.locationPrecision as VenueCoverage['locationPrecision'],
    hasHours: r.hasHours,
    photoCount: r.photoCount,
    venueStatus: r.venueStatus,
    nameSource: r.nameSource as VenueCoverage['nameSource'],
    sourceCount: r.sourceCount,
    sources: sources
      .filter((s) => s.venueId === r.venueId)
      .map(({ venueId: _v, ...s }) => s)
      .sort((a, b) => (a.sourceLabel < b.sourceLabel ? -1 : 1)),
  }))
}

describe('coverage projection', () => {
  let cov: TestDb
  beforeAll(async () => {
    cov = await createTestDb()
  }, 120_000)
  afterAll(async () => {
    await cov.close()
  })

  test('before any refresh the report is empty', async () => {
    const r = await getCoverageReport(cov.db)
    expect(r).toMatchObject({
      asOf: null,
      provinceId: null,
      sources: [],
      provinces: [],
      overlap: [],
    })
    expect(r.totals.venues).toBe(0)
  })

  test('refresh: provinces, facts, precision, sources, overlap; reports; idempotent', async () => {
    const ingest = (c: VenueCandidate) => ingestCandidate(cov.db, service, c, { now: T0 })
    // One venue seen by OSM and a directory (same phone and pin: one venue).
    const a = await ingest(
      venueCandidate('osm', 'node/1', 'San Bong Alpha', { lat: 10.75, lng: 106.7, accuracyM: 15 }),
    )
    const a2 = await ingest(
      venueCandidate(
        'directory_site',
        'https://www.thegioithethao.vn/san-alpha-f-1',
        'San Bong Alpha',
        {
          lat: 10.75,
          lng: 106.7,
          address: '1 Nguyen Van Linh, HCM',
          phone: '+84900100001',
          price: 300_000,
          hours: true,
          photo: 'https://img.example.vn/a.jpg',
        },
      ),
    )
    // A Facebook group post about a pitch in Hanoi (address only).
    await ingest(
      venueCandidate(
        'facebook_page',
        'https://www.facebook.com/groups/999/posts/1',
        'San Bong Beta',
        {
          address: '5 Kim Ma, Ha Noi',
          phone: '+84900100002',
        },
      ),
    )
    // A pin without accuracy and nothing else, far north.
    await ingest(
      venueCandidate('web_page', 'https://gamma.vn/', 'San Bong Gamma', { lat: 21.0, lng: 105.8 }),
    )
    // Nothing that places it.
    await ingest(venueCandidate('web_page', 'https://delta.vn/', 'San Bong Delta', {}))
    // A venue row with no facts and no sources yet (an operator created it).
    await cov.raw.insert(venues).values({ slug: 'bare-venue', displayName: 'Bare' })

    const venueCount = (await cov.raw.select({ id: venues.id }).from(venues)).length
    const r1 = await refreshCoverage(cov.db, { classifier, now: at(0), batchSize: 2 })
    expect(r1).toMatchObject({
      venues: venueCount,
      written: venueCount,
      unchanged: 0,
      batches: Math.ceil(venueCount / 2),
    })

    const rows = await readRows(cov)
    // SQL aggregates equal the pure reference over the stored rows.
    expect(await listCoverageAggregates(cov.db)).toEqual(aggregateCoverage(rows))

    const national = await getCoverageReport(cov.db)
    expect(national.asOf).toBe(at(0).toISOString())
    expect(national.totals.venues).toBe(venueCount)
    expect(national.provinces.map((p) => p.provinceId).sort()).toEqual(
      ['ha-noi', 'ho-chi-minh', 'unknown'].filter((p) => rows.some((r) => r.provinceId === p)),
    )
    const labels = national.sources.map((s) => s.sourceLabel)
    expect(labels).toEqual(
      expect.arrayContaining(['facebook_page', 'osm', 'thegioithethao', 'web_page']),
    )
    const fb = national.sources.find((s) => s.sourceLabel === 'facebook_page')!
    expect(fb).toMatchObject({ venues: 1, withPhone: 1, uniqueVenues: 1, placedByAddress: 1 })
    const merged = a.venueId !== null && a.venueId === a2.venueId
    if (merged) {
      expect(national.overlap).toContainEqual({
        sourceA: 'osm',
        sourceB: 'thegioithethao',
        venues: 1,
      })
      const tgt = national.sources.find((s) => s.sourceLabel === 'thegioithethao')!
      expect(tgt).toMatchObject({
        withPrice: 1,
        withHours: 1,
        withPhotos: 1,
        multiSource: 1,
        uniqueVenues: 0,
      })
      const osm = national.sources.find((s) => s.sourceLabel === 'osm')!
      expect(osm).toMatchObject({ withPrice: 0, withLocation: 1 })
    }
    const unknown = national.provinces.find((p) => p.provinceId === 'unknown')!
    expect(unknown.venues).toBeGreaterThanOrEqual(1)
    expect(unknown.placedByAddress + unknown.placedByLocation).toBe(0)

    const hanoi = await getCoverageReport(cov.db, { provinceId: 'ha-noi', as: 'worker' })
    expect(hanoi.provinceId).toBe('ha-noi')
    expect(hanoi.provinces).toEqual([])
    expect(hanoi.totals.venues).toBe(rows.filter((r) => r.provinceId === 'ha-noi').length)
    expect(hanoi.totals.locationUnknown).toBe(
      rows.filter((r) => r.provinceId === 'ha-noi' && r.locationPrecision === 'unknown').length,
    )
    const nowhere = await getCoverageReport(cov.db, { provinceId: 'ca-mau' })
    expect(nowhere.totals.venues).toBe(0)

    // Nothing changed: nothing is rewritten, the aggregates are rebuilt with the new time.
    const r2 = await refreshCoverage(cov.db, { classifier, now: at(1) })
    expect(r2).toMatchObject({ written: 0, unchanged: venueCount, batches: 1 })
    expect((await getCoverageReport(cov.db)).asOf).toBe(at(1).toISOString())

    // A verified venue changes its row only.
    await cov.raw
      .update(venues)
      .set({ status: 'verified' })
      .where(sql`${venues.id} = ${a2.venueId}`)
    const r3 = await refreshCoverage(cov.db, { classifier, now: at(2) })
    expect(r3).toMatchObject({ written: 1 })
    expect((await getCoverageReport(cov.db)).totals.verified).toBe(1)

    // A deleted venue disappears with its rows (cascade).
    const gone = (await readRows(cov)).find((r) => r.provinceId === 'unknown')!
    await cov.raw.delete(venueFacts).where(sql`${venueFacts.venueId} = ${gone.venueId}`)
    await cov.raw.execute(sql`delete from venue_sources where venue_id = ${gone.venueId}`)
    await cov.raw.execute(sql`delete from observations where venue_id = ${gone.venueId}`)
    await cov.raw.delete(venues).where(sql`${venues.id} = ${gone.venueId}`)
    await refreshCoverage(cov.db, { classifier, now: at(3) })
    expect((await getCoverageReport(cov.db)).totals.venues).toBe(venueCount - 1)
    expect(await listCoverageAggregates(cov.db)).toEqual(aggregateCoverage(await readRows(cov)))
  })

  test('an aborted refresh still leaves consistent aggregates', async () => {
    const ctl = new AbortController()
    ctl.abort()
    const r = await refreshCoverage(cov.db, { classifier, now: at(4), signal: ctl.signal })
    expect(r.batches).toBe(0)
    expect(await listCoverageAggregates(cov.db)).toEqual(aggregateCoverage(await readRows(cov)))
  })

  test('property: the SQL aggregation equals the pure reference on random projections', async () => {
    const label = fc.constantFrom(
      'osm',
      'web_page',
      'thegioithethao',
      'toplist',
      'facebook_page',
      'owner',
    )
    const venueArb = fc.record({
      provinceId: fc.constantFrom('ha-noi', 'ho-chi-minh', 'da-nang', 'unknown'),
      hasPrice: fc.boolean(),
      hasPhone: fc.boolean(),
      hasZalo: fc.boolean(),
      locationPrecision: fc.constantFrom('none', 'precise', 'approximate', 'coarse', 'unknown'),
      hasHours: fc.boolean(),
      photoCount: fc.nat(3),
      venueStatus: fc.constantFrom('verified', 'multi_source', 'unverified'),
      nameSource: fc.constantFrom('observed' as const, 'generated' as const),
      sources: fc.uniqueArray(
        fc.record({
          sourceLabel: label,
          gavePrice: fc.boolean(),
          gavePhone: fc.boolean(),
          gaveZalo: fc.boolean(),
          gaveLocation: fc.boolean(),
          gaveHours: fc.boolean(),
          gavePhoto: fc.boolean(),
        }),
        { selector: (s) => s.sourceLabel, maxLength: 4 },
      ),
    })
    const p = await createTestDb()
    try {
      await fc.assert(
        fc.asyncProperty(fc.array(venueArb, { maxLength: 25 }), async (list) => {
          await p.raw.execute(sql`delete from venue_coverage`)
          await p.raw.execute(sql`delete from venues`)
          const rows: VenueCoverage[] = []
          for (const [i, v] of list.entries()) {
            const [row] = await p.raw
              .insert(venues)
              .values({ slug: `v-${i}`, displayName: `V ${i}` })
              .returning({ id: venues.id })
            const basis =
              v.provinceId === 'unknown'
                ? 'none'
                : i % 2
                  ? ('address' as const)
                  : ('location' as const)
            const sources = [...v.sources].sort((a, b) => (a.sourceLabel < b.sourceLabel ? -1 : 1))
            const r: VenueCoverage = {
              venueId: row!.id,
              ...v,
              provinceBasis: basis,
              sourceCount: sources.length,
              sources,
            }
            rows.push(r)
            const { sources: _s, ...flat } = r
            await p.raw.insert(venueCoverage).values({ ...flat, rowHash: 'x', refreshedAt: T0 })
            if (sources.length)
              await p.raw
                .insert(venueCoverageSources)
                .values(sources.map((s) => ({ venueId: r.venueId, ...s })))
          }
          // Only the aggregation runs: no venue has facts, so skip the per-venue pass.
          const ctl = new AbortController()
          ctl.abort()
          await refreshCoverage(p.db, { classifier, now: T0, signal: ctl.signal })
          expect(await listCoverageAggregates(p.db)).toEqual(aggregateCoverage(rows))
        }),
        { numRuns: 15 },
      )
    } finally {
      await p.close()
    }
  })

  test('writes go through scm_venue_writer only', async () => {
    await expect(
      withVenueWriter(cov.db, service, (tx) =>
        tx.execute(sql`select count(*) from coverage_stats`),
      ),
    ).resolves.toBeTruthy()
  })
})

describe('coverage of merged venues (ADR 0037)', () => {
  let cov: TestDb
  beforeAll(async () => {
    cov = await createTestDb()
  }, 120_000)
  afterAll(async () => {
    await cov.close()
  })

  const merge = (fromVenueId: string, intoVenueId: string) =>
    withVenueWriter(cov.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId,
        intoVenueId,
        pairId: null,
        reason: 'operator',
        actor: service,
        now: T0,
      }),
    )
  const report = () => getCoverageReport(cov.db, { as: 'worker' })
  const label = async (l: string) => (await report()).sources.find((s) => s.sourceLabel === l)
  const consistent = async () =>
    expect(await listCoverageAggregates(cov.db)).toEqual(aggregateCoverage(await readRows(cov)))

  test('merge then refresh counts the canonical venue once with all its sources; split restores both', async () => {
    const ingest = async (c: VenueCandidate) =>
      (await ingestCandidate(cov.db, service, c, { now: T0 })).venueId!
    const alpha = await ingest(
      venueCandidate('osm', 'osm:node/101', 'Alpha Arena', {
        lat: 10.75,
        lng: 106.7,
        accuracyM: 10,
        phone: '+84900200001',
      }),
    )
    const beta = await ingest(
      venueCandidate('web_page', 'https://beta.vn/', 'Beta Pitches', {
        address: '9 Le Loi, HCM',
        price: 250_000,
      }),
    )
    const gamma = await ingest(
      venueCandidate('facebook_page', 'https://www.facebook.com/gamma', 'Gamma Field', {
        address: '3 Kim Ma, Ha Noi',
      }),
    )
    expect(new Set([alpha, beta, gamma]).size).toBe(3)

    const r0 = await refreshCoverage(cov.db, { classifier, now: at(0) })
    expect(r0).toMatchObject({ venues: 3, written: 3, pruned: 0 })
    expect((await report()).totals.venues).toBe(3)
    expect((await label('web_page'))?.uniqueVenues).toBe(1)

    // Beta is merged into Alpha: one venue, known to osm and web_page.
    const event = await merge(beta, alpha)
    const r1 = await refreshCoverage(cov.db, { classifier, now: at(1) })
    expect(r1).toMatchObject({ venues: 2, written: 1, unchanged: 1, pruned: 1 })
    const rows = await readRows(cov)
    expect(rows.map((r) => r.venueId).sort()).toEqual([alpha, gamma].sort())
    const a = rows.find((r) => r.venueId === alpha)!
    expect(a.sources.map((s) => s.sourceLabel)).toEqual(['osm', 'web_page'])
    expect(a).toMatchObject({ sourceCount: 2, hasPrice: true, hasPhone: true })
    expect(a.sources.find((s) => s.sourceLabel === 'web_page')).toMatchObject({ gavePrice: true })
    const merged = await report()
    expect(merged.totals).toMatchObject({ venues: 2, multiSource: 1, uniqueVenues: 1 })
    expect(merged.overlap).toContainEqual({ sourceA: 'osm', sourceB: 'web_page', venues: 1 })
    expect(await label('web_page')).toMatchObject({ venues: 1, multiSource: 1, uniqueVenues: 0 })
    expect(
      (await cov.raw.select().from(venueCoverageSources)).filter((s) => s.venueId === beta),
    ).toEqual([])
    await consistent()

    // Nothing changed since: nothing written, nothing pruned.
    expect(await refreshCoverage(cov.db, { classifier, now: at(2) })).toMatchObject({
      written: 0,
      unchanged: 2,
      pruned: 0,
    })

    // The split makes Beta its own venue again, and Alpha loses its web_page source.
    await splitVenueMerge(cov.db, service, event.id, { now: T0 })
    const r3 = await refreshCoverage(cov.db, { classifier, now: at(3) })
    expect(r3).toMatchObject({ venues: 3, written: 2, unchanged: 1, pruned: 0 })
    const after = await readRows(cov)
    expect(after.find((r) => r.venueId === alpha)!.sources.map((s) => s.sourceLabel)).toEqual([
      'osm',
    ])
    expect(after.find((r) => r.venueId === beta)!.sources.map((s) => s.sourceLabel)).toEqual([
      'web_page',
    ])
    expect((await report()).totals).toMatchObject({ venues: 3, multiSource: 0, uniqueVenues: 3 })
    expect((await report()).overlap).toEqual([])
    await consistent()
  })

  test('a new member with no new source or fact still rewrites the canonical row', async () => {
    const [alpha] = (await readRows(cov)).filter((r) => r.sourceCount === 1 && r.hasPhone)
    const delta = (
      await ingestCandidate(
        cov.db,
        service,
        venueCandidate('osm', 'osm:node/202', 'Delta Corner', {}),
        { now: T0 },
      )
    ).venueId!
    await refreshCoverage(cov.db, { classifier, now: at(4) })
    const before = await readRows(cov)
    await merge(delta, alpha!.venueId)
    const r = await refreshCoverage(cov.db, { classifier, now: at(5) })
    expect(r).toMatchObject({ written: 1, pruned: 1 })
    const row = (await readRows(cov)).find((x) => x.venueId === alpha!.venueId)!
    expect(row).toEqual(before.find((x) => x.venueId === alpha!.venueId))
    const [stored] = await cov.raw
      .select({ refreshedAt: venueCoverage.refreshedAt })
      .from(venueCoverage)
      .where(sql`${venueCoverage.venueId} = ${alpha!.venueId}`)
    expect(stored!.refreshedAt.toISOString()).toBe(at(5).toISOString())
  })

  test('an aborted refresh still prunes merged venues from the report', async () => {
    const rows = await readRows(cov)
    const [x, y] = rows.filter((r) => r.provinceId === 'ho-chi-minh' || r.provinceId === 'ha-noi')
    await merge(y!.venueId, x!.venueId)
    const ctl = new AbortController()
    ctl.abort()
    const r = await refreshCoverage(cov.db, { classifier, now: at(6), signal: ctl.signal })
    expect(r).toMatchObject({ batches: 0, pruned: 1 })
    expect((await report()).totals.venues).toBe(rows.length - 1)
    await consistent()
  })

  test('property: totals equal the canonical venue count after any merges and splits', async () => {
    const p = await createTestDb()
    const kinds = [
      { source: 'osm', ref: (n: number) => `osm:node/${n}`, label: 'osm' },
      { source: 'web_page', ref: (n: number) => `https://w${n}.vn/`, label: 'web_page' },
      {
        source: 'facebook_page',
        ref: (n: number) => `https://www.facebook.com/p${n}`,
        label: 'facebook_page',
      },
      {
        source: 'directory_site',
        ref: (n: number) => `https://thegioithethao.vn/san/${n}`,
        label: 'thegioithethao',
      },
    ] as const
    const labelsOf = new Map<string, Set<string>>()
    const events: { id: string; split: boolean }[] = []
    let serial = 0
    const step = fc.record({
      venues: fc.array(fc.subarray([0, 1, 2, 3]), { minLength: 1, maxLength: 5 }),
      merges: fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 4 }),
      splits: fc.array(fc.nat(), { maxLength: 2 }),
    })
    try {
      await fc.assert(
        fc.asyncProperty(step, async ({ venues: created, merges, splits }) => {
          for (const sourceIdx of created) {
            const n = ++serial
            const [v] = await p.raw
              .insert(venues)
              .values({ slug: `p-${n}`, displayName: `P ${n}` })
              .returning({ id: venues.id })
            labelsOf.set(v!.id, new Set(sourceIdx.map((i) => kinds[i]!.label)))
            if (sourceIdx.length)
              await p.raw.insert(venueSources).values(
                sourceIdx.map((i) => ({
                  venueId: v!.id,
                  source: kinds[i]!.source,
                  sourceRef: kinds[i]!.ref(n),
                  sourceFamily: kinds[i]!.ref(n),
                  lastFetchedAt: T0,
                })),
              )
          }
          const live = async () =>
            (
              await p.raw
                .select({ id: venues.id })
                .from(venues)
                .where(sql`${venues.mergedIntoId} is null`)
            )
              .map((v) => v.id)
              .sort()
          for (const [i, j] of merges) {
            const ids = await live()
            const from = ids[i % ids.length]!
            const into = ids[j % ids.length]!
            if (from === into) continue
            const e = await withVenueWriter(p.db, service, (tx) =>
              mergeInTx(tx, {
                fromVenueId: from,
                intoVenueId: into,
                pairId: null,
                reason: 'auto_merge',
                actor: service,
                now: T0,
              }),
            )
            events.push({ id: e.id, split: false })
          }
          for (const k of splits) {
            const open = events.filter((e) => !e.split)
            if (open.length === 0) break
            const e = open[k % open.length]!
            await splitVenueMerge(p.db, service, e.id, { now: T0 })
            e.split = true
          }

          const r = await refreshCoverage(p.db, { classifier, now: T0, batchSize: 3 })
          const all = await p.raw.select({ id: venues.id, into: venues.mergedIntoId }).from(venues)
          const canonical = all.filter((v) => v.into === null).map((v) => v.id)
          const report = await getCoverageReport(p.db, { as: 'worker' })
          expect(r.venues).toBe(canonical.length)
          expect(report.totals.venues).toBe(canonical.length)
          // Each label counts the canonical venues any of whose members it knows.
          const expected = new Map<string, Set<string>>()
          for (const v of all)
            for (const l of labelsOf.get(v.id) ?? [])
              expected.set(l, (expected.get(l) ?? new Set()).add(v.into ?? v.id))
          expect(Object.fromEntries(report.sources.map((s) => [s.sourceLabel, s.venues]))).toEqual(
            Object.fromEntries([...expected].map(([l, set]) => [l, set.size])),
          )
          const rows = await readRows(p)
          expect(rows.map((x) => x.venueId).sort()).toEqual(canonical.sort())
          expect(await listCoverageAggregates(p.db)).toEqual(aggregateCoverage(rows))
        }),
        { numRuns: 12 },
      )
    } finally {
      await p.close()
    }
  }, 120_000)
})
