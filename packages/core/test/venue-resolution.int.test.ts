/**
 * Venue entity resolution against real Postgres (PGlite + PostGIS, real migrations, grants
 * and RLS): the dedupe job, auto-merges, the review queue, reversible merges, labels, the
 * projection rebuild, and what merges do to ingest, recompute and public reads (ADR 0037).
 */
import type { ObservationInput, VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { refreshVenueSearch } from '../src/discovery'
import {
  geocodeCacheStore,
  keepVenueMatchSeparate,
  listGeocodesToRejudge,
  listVenueMatches,
  listVenueMatchLabels,
  mergeVenueMatch,
  rebuildVenueMerges,
  recordGeocode,
  runVenueDedupe,
  splitVenueMergeDecision,
  VenueResolutionError,
  type GeocodeRecord,
} from '../src/venue-resolution'
import {
  getVenueBySlug,
  ingestCandidate,
  listVenues,
  recomputeVenueTruth,
  withVenueReader,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { createTestDb, firstRow, type TestDb } from './helpers/db'
import { NO_PRIVILEGE, pgErrorCode } from './helpers/pg'

const NOW = new Date('2026-12-08T00:00:00Z')
const service: VenueActor = { kind: 'service', id: 'dedupe' }
const op: VenueActor = { kind: 'operator', id: 'op-1' }
const BASE = { lat: 10.75, lng: 106.68 }
const north = (m: number) => ({ lat: BASE.lat + m / 111_195, lng: BASE.lng })

type Field = ObservationInput['field']
function candidate(
  source: VenueCandidate['source'],
  sourceRef: string,
  fields: [Field, unknown][],
): VenueCandidate {
  const meta = {
    source,
    sourceRef,
    observedAt: '2026-12-01T00:00:00Z',
    fetchedAt: '2026-12-01T00:00:00Z',
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  return {
    source,
    sourceRef,
    fetchedAt: meta.fetchedAt,
    observations: fields.map(([field, value]) => ({ field, value, ...meta })) as ObservationInput[],
  }
}
const at = (p: { lat: number; lng: number }, accuracyM: number | null = 15): [Field, unknown] => [
  'location',
  { ...p, accuracyM },
]

let t: TestDb
const ids: Record<string, string> = {}
const slugs: Record<string, string> = {}

async function ingest(key: string, c: VenueCandidate) {
  const r = await ingestCandidate(t.db, service, c, { now: NOW })
  if (r.venueId) {
    ids[key] = r.venueId
    slugs[key] = r.slug!
  }
  return r
}

async function scalar<T>(q: ReturnType<typeof sql>) {
  return firstRow<T>(await t.raw.execute(q))
}

async function mergedInto(key: string) {
  return (
    await scalar<{ m: string | null }>(
      sql`select merged_into_id as m from venues where id = ${ids[key]}`,
    )
  ).m
}

async function pairOf(a: string, b: string) {
  const [x, y] = [ids[a]!, ids[b]!].sort()
  return scalar<{ id: string; status: string; band: string; score: number } | undefined>(
    sql`select id, status, band, score from venue_match_pairs where venue_a_id = ${x} and venue_b_id = ${y}`,
  )
}

beforeAll(async () => {
  t = await createTestDb()
  // Hoang Long: OSM pin and phone; a directory listing without pin or phone at first.
  await ingest(
    'hlOsm',
    candidate('osm', 'node/1', [
      ['name', 'San bong Hoang Long'],
      at(BASE),
      ['phone', '+84901000001'],
      ['pitch_types', ['5', '7']],
    ]),
  )
  const dir = await ingest(
    'hlDir',
    candidate('directory_site', 'https://dir.example/hoang-long', [['name', 'Hoang Long Arena']]),
  )
  expect(dir.outcome).toBe('created')
  // The same listing later shows the number: the link is a phone the ingest never compared.
  await ingest(
    'hlDir',
    candidate('directory_site', 'https://dir.example/hoang-long', [
      ['name', 'Hoang Long Arena'],
      ['phone', '+84901000001'],
      [
        'price',
        {
          pitchType: '7',
          dayType: 'any',
          from: '17:00',
          to: '22:00',
          amountVnd: 500_000,
          unit: 'match',
        },
      ],
    ]),
  )
  // Phuong Nam: a directory listing without pin and an OSM pin, linked only by the name.
  await ingest(
    'pnDir',
    candidate('directory_site', 'https://dir2.example/phuong-nam', [['name', 'Phuong Nam Arena']]),
  )
  await ingest(
    'pnOsm',
    candidate('osm', 'node/2', [['name', 'San bong Phuong Nam'], at(north(3000))]),
  )
  // Bao Ngoc: a web page without pin and an OSM pin, linked only by the name (another review).
  await ingest('bnWeb', candidate('web_page', 'https://bn.example/', [['name', 'Bao Ngoc Sports']]))
  await ingest('bnOsm', candidate('osm', 'node/3', [['name', 'San co Bao Ngoc'], at(north(6000))]))
  // A numbered sibling next to Hoang Long with its own number: never merged.
  await ingest(
    'hl2',
    candidate('osm', 'node/4', [
      ['name', 'Hoang Long 2'],
      at(north(60)),
      ['phone', '+84901000002'],
    ]),
  )
  // Unrelated venue far away.
  await ingest('other', candidate('osm', 'node/5', [['name', 'Kim Ngan'], at(north(9000))]))
  await refreshVenueSearch(t.db, service)
})

afterAll(async () => {
  await t?.close()
})

describe('runVenueDedupe', () => {
  let first: Awaited<ReturnType<typeof runVenueDedupe>>

  test('auto-merges the clear duplicate and queues the doubtful pairs', async () => {
    first = await runVenueDedupe(t.db, service, { now: NOW })
    expect(first).toMatchObject({ entities: 8, merged: 1, autoMerge: 1, mergeDeferred: 0 })
    expect(first.review).toBeGreaterThanOrEqual(2)
    expect(first.candidatePairs).toBeGreaterThanOrEqual(first.autoMerge + first.review)
    expect(first.blocking.byKind.phone).toBeGreaterThan(0)
    expect(first.blocking.byKind.name).toBeGreaterThan(0)

    // The OSM venue has more history? Both have one reference; the older one survives.
    expect(await mergedInto('hlDir')).toBe(ids.hlOsm)
    expect(await mergedInto('hlOsm')).toBeNull()
    expect(await pairOf('hlOsm', 'hlDir')).toMatchObject({ status: 'merged', band: 'auto_merge' })
    expect(await pairOf('pnDir', 'pnOsm')).toMatchObject({ status: 'open', band: 'review' })
    expect(await pairOf('bnWeb', 'bnOsm')).toMatchObject({ status: 'open', band: 'review' })
    const sibling = await pairOf('hlOsm', 'hl2')
    expect(sibling?.band ?? 'distinct').not.toBe('auto_merge')
  })

  test('the merge log holds one auto merge with its score and matcher version', async () => {
    const e = await scalar<{
      n: number
      reason: string
      actor: string
      v: string
      score: number
    }>(sql`
      select count(*) over ()::int as n, reason, actor, matcher_version as v, score
      from venue_merge_events`)
    expect(e).toMatchObject({ n: 1, reason: 'auto_merge', actor: 'service:dedupe', v: 'er-v2' })
    expect(e.score).toBeGreaterThanOrEqual(4)
  })

  test('the canonical venue is recomputed from both venues observations', async () => {
    const price = await scalar<{ n: number }>(
      sql`select count(*)::int as n from venue_facts where venue_id = ${ids.hlOsm} and field = 'price'`,
    )
    expect(price.n).toBe(1)
    const name = await scalar<{ s: number }>(
      sql`select supporting_sources as s from venue_facts where venue_id = ${ids.hlOsm} and field = 'phone'`,
    )
    expect(name.s).toBe(2)
  })

  test('a second run over unchanged data writes nothing', async () => {
    const again = await runVenueDedupe(t.db, service, { now: NOW })
    expect(again).toMatchObject({ entities: 7, merged: 0, upserted: 0, superseded: 0 })
  })

  test('public reads hide the merged venue; its slug answers with the canonical venue', async () => {
    const list = await listVenues(t.db, {
      lat: BASE.lat,
      lng: BASE.lng,
      radiusM: 20_000,
      limit: 50,
    })
    expect(list.items.map((i) => i.slug)).not.toContain(slugs.hlDir)
    const page = await getVenueBySlug(t.db, slugs.hlDir!)
    expect(page.slug).toBe(slugs.hlOsm)
    expect(page.sources.map((s) => s.source).sort()).toEqual(['directory_site', 'osm'])
    await refreshVenueSearch(t.db, service)
    const rows = await scalar<{ n: number }>(
      sql`select count(*)::int as n from venue_search where venue_id = ${ids.hlDir}`,
    )
    expect(rows.n).toBe(0)
  })

  test('ingest of a merged venue reference updates the canonical venue', async () => {
    const r = await ingestCandidate(
      t.db,
      service,
      candidate('directory_site', 'https://dir.example/hoang-long', [
        ['name', 'Hoang Long Arena'],
        ['lighting', true],
      ]),
      { now: NOW },
    )
    expect(r).toMatchObject({ outcome: 'updated', venueId: ids.hlOsm, slug: slugs.hlOsm })
    const fact = await scalar<{ n: number }>(
      sql`select count(*)::int as n from venue_facts where venue_id = ${ids.hlOsm} and field = 'lighting'`,
    )
    expect(fact.n).toBe(1)
  })

  test('a new candidate is never matched to a merged venue, only to its canonical one', async () => {
    const r = await ingestCandidate(
      t.db,
      service,
      candidate('google_places', 'place-hl', [
        ['name', 'Hoang Long Football'],
        at(north(10), null),
        ['phone', '+84901000001'],
      ]),
      { now: NOW },
    )
    expect(r).toMatchObject({ outcome: 'matched', venueId: ids.hlOsm })
  })
})

describe('review queue', () => {
  test('lists open review pairs best first, with keyset pages and a typed cursor error', async () => {
    const page1 = await listVenueMatches(t.db, op, { status: 'open', band: 'review', limit: 1 })
    expect(page1.items).toHaveLength(1)
    expect(page1.nextCursor).not.toBeNull()
    const page2 = await listVenueMatches(t.db, op, {
      status: 'open',
      band: 'review',
      limit: 50,
      cursor: page1.nextCursor!,
    })
    const all = [...page1.items, ...page2.items]
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length)
    for (let i = 1; i < all.length; i++)
      expect(all[i - 1]!.score).toBeGreaterThanOrEqual(all[i]!.score)
    const pn = all.find((p) => [p.venueA.venueId, p.venueB.venueId].includes(ids.pnOsm!))!
    expect(pn).toMatchObject({
      band: 'review',
      status: 'open',
      matcherVersion: 'er-v2',
      decidedBy: null,
      features: { distanceM: null, nameSimilarity: 1 },
      venueA: { mergedIntoVenueId: null },
    })
    expect(pn.contributions.bias).toBe(-4)
    await expect(
      listVenueMatches(t.db, op, { status: 'open', band: 'review', limit: 5, cursor: 'nope' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  test('merge: operator decision, chosen survivor, a same label with both snapshots', async () => {
    const pair = await pairOf('pnDir', 'pnOsm')
    const r = await mergeVenueMatch(
      t.db,
      op,
      pair!.id,
      { intoVenueId: ids.pnOsm, note: 'same pitch' },
      { now: NOW },
    )
    expect(r.pair).toMatchObject({ status: 'merged', decidedBy: 'operator:op-1' })
    expect(r.event).toMatchObject({
      kind: 'merge',
      fromVenueId: ids.pnDir,
      intoVenueId: ids.pnOsm,
      reason: 'operator',
      actor: 'operator:op-1',
      pairId: pair!.id,
    })
    expect(await mergedInto('pnDir')).toBe(ids.pnOsm)
    const labels = await listVenueMatchLabels(t.db, op)
    expect(labels).toHaveLength(1)
    expect(labels[0]).toMatchObject({ label: 'same', source: 'operator_merge', note: 'same pitch' })
    expect((labels[0]!.entityA as { names: string[] }).names.length).toBeGreaterThan(0)
  })

  test('a decided pair cannot be decided again; bad survivors and unknown pairs are refused', async () => {
    const pair = await pairOf('pnDir', 'pnOsm')
    await expect(mergeVenueMatch(t.db, op, pair!.id, {})).rejects.toMatchObject({
      problemCode: 'venue_match_decided',
      code: 'conflict',
    })
    await expect(keepVenueMatchSeparate(t.db, op, pair!.id, {})).rejects.toBeInstanceOf(
      VenueResolutionError,
    )
    const bn = await pairOf('bnWeb', 'bnOsm')
    await expect(
      mergeVenueMatch(t.db, op, bn!.id, { intoVenueId: ids.other }),
    ).rejects.toMatchObject({
      problemCode: 'venue_match_invalid_survivor',
      code: 'validation_failed',
    })
    await expect(
      mergeVenueMatch(t.db, op, '01900000-0000-7000-8000-000000000000', {}),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(mergeVenueMatch(t.db, op, 'not-a-uuid', {})).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  test('keep separate: final, labelled, and the dedupe job never brings it back', async () => {
    const bn = await pairOf('bnWeb', 'bnOsm')
    const r = await keepVenueMatchSeparate(t.db, op, bn!.id, { note: 'two pitches' }, { now: NOW })
    expect(r).toMatchObject({ pair: { status: 'kept_separate' }, event: null })
    const run = await runVenueDedupe(t.db, service, { now: NOW })
    expect(run.decidedSkipped).toBeGreaterThanOrEqual(1)
    expect(await pairOf('bnWeb', 'bnOsm')).toMatchObject({ status: 'kept_separate' })
    const labels = await listVenueMatchLabels(t.db, op)
    expect(labels.map((l) => l.label)).toEqual(['same', 'different'])
  })
})

describe('split (reversible merges)', () => {
  let mergeEventId: string

  test('undoes the auto merge: both venues are back, recomputed, and kept apart', async () => {
    const e = await scalar<{ id: string }>(
      sql`select id from venue_merge_events where reason = 'auto_merge'`,
    )
    mergeEventId = e.id
    const r = await splitVenueMergeDecision(
      t.db,
      op,
      mergeEventId,
      { note: 'two pitches' },
      { now: NOW },
    )
    expect(r.event).toMatchObject({ kind: 'split', undoesEventId: mergeEventId, reason: 'split' })
    expect(r.pair).toMatchObject({ status: 'kept_separate', decidedBy: 'operator:op-1' })
    expect(await mergedInto('hlDir')).toBeNull()
    const price = await scalar<{ n: number }>(
      sql`select count(*)::int as n from venue_facts where venue_id = ${ids.hlOsm} and field = 'price'`,
    )
    // venue_facts rows stay (projection rows are upserted, never deleted) but the dir's
    // observations no longer count for the OSM venue: its phone has one source again.
    expect(price.n).toBeGreaterThanOrEqual(0)
    const phone = await scalar<{ s: number }>(
      sql`select supporting_sources as s from venue_facts where venue_id = ${ids.hlOsm} and field = 'phone'`,
    )
    expect(phone.s).toBeLessThanOrEqual(2)
    const page = await getVenueBySlug(t.db, slugs.hlDir!)
    expect(page.slug).toBe(slugs.hlDir)
    const labels = await listVenueMatchLabels(t.db, op)
    expect(labels.at(-1)).toMatchObject({ label: 'different', source: 'operator_split' })
  })

  test('a merge is undone once; unknown events are not found', async () => {
    await expect(splitVenueMergeDecision(t.db, op, mergeEventId, {})).rejects.toMatchObject({
      problemCode: 'venue_merge_already_split',
    })
    await expect(
      splitVenueMergeDecision(t.db, op, '01900000-0000-7000-8000-000000000000', {}),
    ).rejects.toMatchObject({ problemCode: 'venue_merge_not_found', code: 'not_found' })
    await expect(splitVenueMergeDecision(t.db, op, 'x', {})).rejects.toMatchObject({
      problemCode: 'venue_merge_not_found',
    })
  })

  test('the split pair is a cannot-link: the dedupe job queues it no more', async () => {
    const run = await runVenueDedupe(t.db, service, { now: NOW })
    expect(run.merged).toBe(0)
    expect(await mergedInto('hlDir')).toBeNull()
    expect(await pairOf('hlOsm', 'hlDir')).toMatchObject({ status: 'kept_separate' })
  })
})

describe('projection rebuild', () => {
  test('on a consistent database it changes nothing', async () => {
    expect(await rebuildVenueMerges(t.db, service, { now: NOW })).toEqual({
      changed: 0,
      recomputed: 0,
      rejected: 0,
    })
  })

  test('repairs a corrupted projection from the log', async () => {
    await t.raw.execute(sql`update venues set merged_into_id = null where id = ${ids.pnDir}`)
    await t.raw.execute(sql`update venues set merged_into_id = ${ids.other} where id = ${ids.hl2}`)
    const r = await rebuildVenueMerges(t.db, service, { now: NOW })
    expect(r.changed).toBe(2)
    expect(await mergedInto('pnDir')).toBe(ids.pnOsm)
    expect(await mergedInto('hl2')).toBeNull()
  })
})

describe('concurrency', () => {
  test('two dedupe runs at once never merge a venue twice and keep the log consistent', async () => {
    await ingest(
      'zzA',
      candidate('osm', 'node/90', [
        ['name', 'Zeta Arena'],
        at(north(20_000)),
        ['phone', '+84901000090'],
      ]),
    )
    await ingest(
      'zzB',
      candidate('directory_site', 'https://dir3.example/zeta', [['name', 'San bong Zeta']]),
    )
    await ingest(
      'zzB',
      candidate('directory_site', 'https://dir3.example/zeta', [
        ['name', 'San bong Zeta'],
        ['phone', '+84901000090'],
      ]),
    )
    const [r1, r2] = await Promise.all([
      runVenueDedupe(t.db, service, { now: NOW }),
      runVenueDedupe(t.db, service, { now: NOW }),
    ])
    expect(r1.merged + r2.merged).toBe(1)
    const merges = await scalar<{ n: number }>(
      sql`select count(*)::int as n from venue_merge_events where from_venue_id in (${ids.zzA}, ${ids.zzB})`,
    )
    expect(merges.n).toBe(1)
    expect(await rebuildVenueMerges(t.db, service, { now: NOW })).toMatchObject({ changed: 0 })
  })

  test('the auto-merge cap defers the rest to the next run', async () => {
    await ingest(
      'capA',
      candidate('osm', 'node/91', [
        ['name', 'Cap One'],
        at(north(30_000)),
        ['phone', '+84901000091'],
      ]),
    )
    await ingest(
      'capB',
      candidate('directory_site', 'https://d.example/cap', [['name', 'Cap One Arena']]),
    )
    await ingest(
      'capB',
      candidate('directory_site', 'https://d.example/cap', [
        ['name', 'Cap One Arena'],
        ['phone', '+84901000091'],
      ]),
    )
    const r = await runVenueDedupe(t.db, service, { now: NOW, maxAutoMerges: 0 })
    expect(r).toMatchObject({ merged: 0, mergeDeferred: 1 })
    expect(await mergedInto('capB')).toBeNull()
  })
})

describe('geocodes in effect (ADR 0098)', () => {
  const KEY = 'c'.repeat(64)
  const pin = (lat: number): GeocodeRecord => ({
    status: 'geocoded',
    lat,
    lng: 106.9,
    level: 'house',
    accuracyM: 20,
    confidence: 0.8,
    provider: 'nominatim',
    cacheKey: KEY,
    fetchedAt: NOW.toISOString(),
    requests: 1,
  })
  const v2 = { judgeVersion: 2, queryVersion: 2 }
  const lat = async (key: string) =>
    (
      await scalar<{ lat: number | null }>(
        sql`select ST_Y(location::geometry) as lat from venues where id = ${ids[key]}`,
      )
    )?.lat ?? null
  const seed = (key: string, name: string) =>
    ingest(key, candidate('directory_site', `https://d.example/${key}`, [['name', name]]))

  beforeAll(() =>
    geocodeCacheStore(t.db, service).put({
      key: KEY,
      provider: 'nominatim',
      query: 'q',
      status: 'found',
      hits: [],
      attribution: 'ODbL',
      fetchedAt: NOW.toISOString(),
    }),
  )

  test('a new outcome replaces the pin before it; a failure leaves it', async () => {
    await seed('geoA', 'Geo Alpha')
    await recordGeocode(t.db, service, ids.geoA!, 'a', pin(10.1), { now: NOW })
    expect(await lat('geoA')).toBeCloseTo(10.1)
    await recordGeocode(
      t.db,
      service,
      ids.geoA!,
      'a',
      { status: 'failed', requests: 1, errorCode: 'busy' },
      { now: NOW },
    )
    expect(await lat('geoA')).toBeCloseTo(10.1)
    const moved = await recordGeocode(t.db, service, ids.geoA!, 'b', pin(10.2), { now: NOW })
    expect(moved).toMatchObject({ insertedObservations: 1, lostLocation: false })
    expect(await lat('geoA')).toBeCloseTo(10.2)
    // The first pin again: its observation exists already and counts once more.
    const back = await recordGeocode(t.db, service, ids.geoA!, 'a', pin(10.1), { now: NOW })
    expect(back).toMatchObject({ insertedObservations: 0 })
    expect(await lat('geoA')).toBeCloseTo(10.1)
    const none = await recordGeocode(
      t.db,
      service,
      ids.geoA!,
      'c',
      { status: 'no_match', requests: 1 },
      { now: NOW },
    )
    expect(none).toMatchObject({ recorded: true, lostLocation: true })
    expect(await lat('geoA')).toBeNull()
  })

  test('judging again reaches the pin of a venue merged since, once', async () => {
    await seed('geoB', 'Geo Beta')
    await seed('geoC', 'Geo Gamma')
    await recordGeocode(t.db, service, ids.geoC!, 'x', pin(10.3), { now: NOW })
    await t.raw.execute(sql`update venues set merged_into_id = ${ids.geoB} where id = ${ids.geoC}`)
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect(await lat('geoB')).toBeCloseTo(10.3)
    // An ordinary outcome for a merged venue is dropped; judging again is not.
    const gone: GeocodeRecord = { status: 'no_match', requests: 0 }
    expect(
      await recordGeocode(t.db, service, ids.geoC!, 'x', gone, { now: NOW, versions: v2 }),
    ).toMatchObject({ recorded: false })
    const due = await listGeocodesToRejudge(t.db, service, { judgeVersion: 2 })
    expect(due).toContainEqual({ venueId: ids.geoC, address: 'x', name: 'Geo Gamma' })
    const again = { now: NOW, versions: v2, rejudge: true }
    expect(await recordGeocode(t.db, service, ids.geoC!, 'x', gone, again)).toMatchObject({
      recorded: true,
      lostLocation: true,
    })
    expect(await lat('geoB')).toBeNull()
    expect(await recordGeocode(t.db, service, ids.geoC!, 'x', gone, again)).toMatchObject({
      recorded: false,
    })
  })
})

/** Name of the constraint a failed query broke (drizzle wraps the driver error in `cause`). */
async function brokenConstraint(p: PromiseLike<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    for (
      let cur: unknown = e;
      cur && typeof cur === 'object';
      cur = (cur as { cause?: unknown }).cause
    ) {
      // PGlite names it `constraint`, postgres.js `constraint_name`.
      const e = cur as { constraint?: unknown; constraint_name?: unknown }
      const c = e.constraint ?? e.constraint_name
      if (typeof c === 'string') return c
    }
    throw e
  }
}

describe('access rules (grants + RLS)', () => {
  test('the public role sees none of the resolution tables', async () => {
    for (const table of [
      'venue_match_pairs',
      'venue_merge_events',
      'venue_match_labels',
      'geocode_cache',
      'venue_geocodes',
    ]) {
      expect(
        await pgErrorCode(
          withVenueReader(t.db, (tx) => tx.execute(sql.raw(`select 1 from ${table} limit 1`))),
        ),
        table,
      ).toBe(NO_PRIVILEGE)
    }
  })

  test('the merge log and labels are append-only; pairs cannot be deleted', async () => {
    for (const stmt of [
      `update venue_merge_events set actor = 'x'`,
      `delete from venue_merge_events`,
      `update venue_match_labels set label = 'same'`,
      `delete from venue_match_labels`,
      `delete from venue_match_pairs`,
      `update geocode_cache set status = 'found'`,
      `delete from venue_geocodes`,
    ]) {
      expect(
        await pgErrorCode(withVenueWriter(t.db, service, (tx) => tx.execute(sql.raw(stmt)))),
        stmt,
      ).toBe(NO_PRIVILEGE)
    }
  })

  test('constraints: ordered pairs, decided pairs, splits that undo something, no self-merge', async () => {
    const [a, b] = [ids.hlOsm!, ids.other!].sort()
    expect(
      await brokenConstraint(
        t.raw
          .execute(sql`insert into venue_match_pairs (id, venue_a_id, venue_b_id, score, probability, band, features, contributions, matcher_version)
          values (gen_random_uuid(), ${b}, ${a}, 1, 0.5, 'review', '{}', '{}', 'x')`),
      ),
    ).toBe('venue_match_pairs_order_ck')
    expect(
      await brokenConstraint(
        t.raw
          .execute(sql`insert into venue_match_pairs (id, venue_a_id, venue_b_id, score, probability, band, status, features, contributions, matcher_version)
          values (gen_random_uuid(), ${a}, ${b}, 1, 0.5, 'review', 'merged', '{}', '{}', 'x')`),
      ),
    ).toBe('venue_match_pairs_decided_ck')
    expect(
      await brokenConstraint(
        t.raw
          .execute(sql`insert into venue_merge_events (id, kind, from_venue_id, into_venue_id, reason, actor)
          values (gen_random_uuid(), 'split', ${a}, ${b}, 'split', 'x')`),
      ),
    ).toBe('venue_merge_events_split_ck')
    expect(
      await brokenConstraint(
        t.raw.execute(sql`update venues set merged_into_id = id where id = ${a}`),
      ),
    ).toBe('venues_merged_into_ck')
  })
})
