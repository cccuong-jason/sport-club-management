/**
 * Closure hints feed venue truth (ADR 0040) on a real Postgres (PGlite) with the real
 * migrations, roles and RLS. Signals take their real paths: social posts are ingested and
 * recorded as change events (recordRefStates), dataset items are reconciled (not_seen), and
 * check-ins go through the match check-in sink. evaluateVenueClosures() then judges them.
 */
import type { VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { recordRefStates } from '../src/crawl-coverage'
import { reconcileCrawlItems, syncCrawlSources, type CrawlSourceDefinition } from '../src/crawler'
import { withClub } from '../src/db/client'
import { uuidv7 } from '../src/db/uuidv7'
import { venueTruthObservationSink } from '../src/matches/venue-sink'
import { withOpsRole } from '../src/ops/repository/tx'
import { DEFAULT_VENUE_TRUTH_CONFIG } from '../src/venue-truth/domain'
import {
  evaluateVenueClosures,
  ingestCandidate,
  listVenueClosureDecisions,
  rebuildVenueClosureState,
  recordVenueObservations,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { mergeInTx } from '../src/venue-resolution/repository/merges'
import { createTestDb, ctxOf, firstRow, seedClub, seedUser, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-10T00:00:00Z')
const DAY = 86_400_000
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY)
const service: VenueActor = { kind: 'service', id: 'closure-test' }
const HASH = (n: number) => n.toString(16).padStart(64, '0')

let t: TestDb
let place = 0

const def = (id: string, candidateSource: CrawlSourceDefinition['candidateSource']) =>
  ({
    id,
    adapter: id === 'osm_extract' ? 'osm_extract' : 'stub',
    candidateSource,
    description: '',
    baseUrl: null,
    allowedPaths: [],
    rateLimitMs: 2000,
    robotsPolicy: id === 'osm_extract' ? 'dataset_download' : 'respect',
    enabled: true,
    granularity: 'area',
    cellSizeKm: null,
    recrawlDays: 7,
    priority: 50,
    settings: {},
  }) as CrawlSourceDefinition

beforeAll(async () => {
  t = await createTestDb()
  await syncCrawlSources(t.db, [def('osm_extract', 'osm'), def('fb_groups', 'facebook_page')])
}, 120_000)
afterAll(async () => {
  await t?.close()
})

/** A named OSM venue at its own spot (5 km apart from the others). */
async function osmVenue(name: string) {
  place++
  const at = { lat: 10 + place * 0.05, lng: 106.5 }
  const ref = `way/${1000 + place}`
  const meta = {
    source: 'osm' as const,
    sourceRef: ref,
    observedAt: daysAgo(90).toISOString(),
    fetchedAt: daysAgo(90).toISOString(),
    evidenceKey: null,
    extractor: 'osm-extract-v1',
    extractorConfidence: 0.9,
  }
  const r = await ingestCandidate(
    t.db,
    service,
    {
      source: 'osm',
      sourceRef: ref,
      fetchedAt: meta.fetchedAt,
      observations: [
        { ...meta, field: 'name', value: name },
        { ...meta, field: 'location', value: { ...at, accuracyM: 20 } },
      ],
    },
    { now: daysAgo(90) },
  )
  expect(r.outcome).toBe('created')
  return { venueId: r.venueId!, at, ref, name }
}

type Venue = Awaited<ReturnType<typeof osmVenue>>
let post = 0

/** A group post about the venue saying it is closed (or open), ingested and recorded. */
async function groupPost(
  v: Venue,
  group: string,
  d: number,
  opts: { status?: 'closed' | 'open'; text?: number } = {},
) {
  post++
  const ref = `https://www.facebook.com/groups/${group}/posts/${post}`
  const when = daysAgo(d).toISOString()
  const meta = {
    source: 'facebook_page' as const,
    sourceRef: ref,
    observedAt: when,
    fetchedAt: when,
    evidenceKey: null,
    extractor: 'social-rules-v1',
    extractorConfidence: 0.5,
    evidenceHash: HASH(opts.text ?? post),
  }
  const candidate: VenueCandidate = {
    source: 'facebook_page',
    sourceRef: ref,
    fetchedAt: when,
    observations: [
      { ...meta, field: 'name', value: v.name },
      { ...meta, field: 'location', value: { ...v.at, accuracyM: 30 } },
      // An opening read from a post's text is a low-confidence hint (ADR 0036).
      {
        ...meta,
        field: 'status',
        value: opts.status ?? 'closed',
        extractorConfidence: opts.status === 'open' ? 0.2 : 0.5,
      },
    ],
  }
  const r = await ingestCandidate(t.db, service, candidate, { now: daysAgo(d) })
  expect(r.venueId, 'the post matches its venue').toBe(v.venueId)
  await recordRefStates(t.db, {
    runId: uuidv7(),
    sourceId: 'fb_groups',
    areaId: 'ho-chi-minh',
    unitKey: null,
    frontierId: null,
    snapshotSha256: HASH(100_000 + post),
    observedAt: when,
    candidates: [candidate],
  })
  return ref
}

const evaluate = (now = NOW, config = DEFAULT_VENUE_TRUTH_CONFIG) =>
  evaluateVenueClosures(t.db, service, { now, config })

async function stateOf(venueId: string) {
  const r = await t.raw.execute(sql`
    select s.possibly_closed, s.since, v.status
    from venues v left join venue_closure_state s on s.venue_id = v.id
    where v.id = ${venueId}`)
  return firstRow<{
    possibly_closed: boolean | null
    since: Date | string | null
    status: string
  }>(r)
}

async function decisionsOf(venueId: string) {
  return (await listVenueClosureDecisions(t.db, service, venueId)).items
}

describe('the two-witness rule end to end', () => {
  test('two Facebook groups flag the venue; the trail names both; a rerun adds nothing', async () => {
    const v = await osmVenue('Lotus Pitch')
    await groupPost(v, '111', 5)
    expect((await evaluate()).flagged).toBe(0)
    expect((await stateOf(v.venueId)).status).not.toBe('possibly_closed')

    await groupPost(v, '222', 3)
    const r = await evaluate()
    expect(r.flagged).toBe(1)
    expect(r.statusChanges).toContainEqual(
      expect.objectContaining({ venueId: v.venueId, to: 'possibly_closed' }),
    )
    expect(await stateOf(v.venueId)).toMatchObject({
      possibly_closed: true,
      status: 'possibly_closed',
    })

    const [d] = await decisionsOf(v.venueId)
    expect(d).toMatchObject({
      outcome: 'possibly_closed',
      reason: 'closure_hints',
      witnessWeight: 2,
      contradiction: null,
      windowDays: 60,
      ruleVersion: 'closure-v1',
      decidedAt: NOW.toISOString(),
    })
    expect(d!.witnesses.map((w) => w.family)).toEqual(['facebook:group:111', 'facebook:group:222'])
    expect(d!.witnesses.every((w) => w.signals[0]!.kind === 'closure_hint')).toBe(true)

    // Idempotent: the same evaluation again appends nothing.
    expect(await evaluate()).toMatchObject({ flagged: 0, cleared: 0 })
    expect(await decisionsOf(v.venueId)).toHaveLength(1)
  })

  test('the same text copied into two groups is one witness', async () => {
    const v = await osmVenue('Copy Pitch')
    await groupPost(v, '311', 4, { text: 777 })
    await groupPost(v, '322', 3, { text: 777 })
    await evaluate()
    expect((await stateOf(v.venueId)).possibly_closed).toBeNull()
    // The change events carry the text hash.
    const r = await t.raw.execute(
      sql`select distinct evidence_hash from crawl_change_events
          where kind = 'closure_hint' and source_ref like '%/groups/3_%'`,
    )
    expect((r as unknown as { rows: { evidence_hash: string }[] }).rows).toEqual([
      { evidence_hash: HASH(777) },
    ])
  })

  test('one group posting five times is one witness', async () => {
    const v = await osmVenue('Spam Pitch')
    for (let i = 0; i < 5; i++) await groupPost(v, '411', 10 - i)
    await evaluate()
    expect((await stateOf(v.venueId)).possibly_closed).toBeNull()
  })

  test('crawled closed reports alone do not set reported_closed (the rule decides)', async () => {
    const v = await osmVenue('Hint Pitch')
    await groupPost(v, '511', 4)
    await groupPost(v, '522', 3)
    // Before any evaluation: two crawled pages say closed, but they are hints only.
    expect((await stateOf(v.venueId)).status).not.toBe('possibly_closed')
    await evaluate()
    expect((await stateOf(v.venueId)).status).toBe('possibly_closed')
  })
})

describe('contradictions and lapse', () => {
  test('an opening post newer than the hints clears the flag (contradicted)', async () => {
    const v = await osmVenue('Reopen Pitch')
    await groupPost(v, '611', 6)
    await groupPost(v, '622', 5)
    await evaluate()
    expect((await stateOf(v.venueId)).possibly_closed).toBe(true)
    await groupPost(v, '633', 2, { status: 'open' })
    const r = await evaluate()
    expect(r.cleared).toBeGreaterThanOrEqual(1)
    const [latest] = await decisionsOf(v.venueId)
    expect(latest).toMatchObject({ outcome: 'cleared', reason: 'contradicted', witnesses: [] })
    expect(latest!.contradiction).toMatchObject({ kind: 'opening_hint' })
    expect(await stateOf(v.venueId)).toMatchObject({ possibly_closed: false, since: null })
    expect((await stateOf(v.venueId)).status).not.toBe('possibly_closed')
  })

  test('a player check-in clears the flag', async () => {
    const v = await osmVenue('Checkin Pitch')
    await groupPost(v, '711', 6)
    await groupPost(v, '722', 5)
    await evaluate()
    await venueTruthObservationSink(t.db, service).record({
      venueId: v.venueId,
      source: 'player_checkin',
      observedAt: daysAgo(1),
      location: v.at,
      accuracyM: 15,
      distanceM: 3,
      matchId: uuidv7(),
    })
    await evaluate()
    expect((await decisionsOf(v.venueId))[0]!.contradiction).toMatchObject({ kind: 'checkin' })
    expect((await stateOf(v.venueId)).possibly_closed).toBe(false)
  })

  test('a confirmed played match at the venue clears the flag', async () => {
    const v = await osmVenue('Match Pitch')
    await groupPost(v, '811', 6)
    await groupPost(v, '822', 5)
    await evaluate()
    const a = await seedUser(t, 'Host Admin')
    const b = await seedUser(t, 'Guest Admin')
    const host = await seedClub(t, 'Host FC', a)
    const guest = await seedClub(t, 'Guest FC', b)
    const matchId = uuidv7()
    const ends = daysAgo(1)
    await t.raw.execute(sql`
      insert into match_posts (id, club_id, host_club_name, share_token, venue_id, venue_name,
        starts_at, ends_at, pitch_type, level_min, level_max, fee_split, guest_club_id, status)
      values (${matchId}, ${host}, 'Host FC', ${`tok-${matchId}`}, ${v.venueId}, ${v.name},
        ${new Date(ends.getTime() - 5_400_000).toISOString()}::timestamptz,
        ${ends.toISOString()}::timestamptz, 'seven_a_side', 2, 3, 'split_even', ${guest},
        'played')`)
    await t.raw.execute(sql`
      insert into match_results (match_id, host_club_id, guest_club_id, outcome, host_score,
        guest_score, proposed_by, proposed_at, confirmed_at, confirmed_by)
      values (${matchId}, ${host}, ${guest}, 'played', 2, 1, 'host',
        ${ends.toISOString()}::timestamptz, ${ends.toISOString()}::timestamptz, 'guest')`)
    await evaluate()
    expect((await decisionsOf(v.venueId))[0]!.contradiction).toMatchObject({
      kind: 'confirmed_match',
      id: matchId,
    })
  })

  test('hints older than the window lapse; a fresh pair flags again', async () => {
    const v = await osmVenue('Old Pitch')
    await groupPost(v, '911', 6)
    await groupPost(v, '922', 5)
    await evaluate()
    const later = new Date(NOW.getTime() + 70 * DAY)
    const r = await evaluate(later)
    expect(r.cleared).toBeGreaterThanOrEqual(1)
    expect((await decisionsOf(v.venueId))[0]).toMatchObject({
      outcome: 'cleared',
      reason: 'lapsed',
      contradiction: null,
    })
  })
})

describe('not_seen from a dataset (ADR 0038)', () => {
  test('a not_seen weighs half: with one group it is 1.5, not enough by default', async () => {
    const v = await osmVenue('Gone Pitch')
    const reconcile = (version: string, refs: string[]) =>
      reconcileCrawlItems(t.db, {
        sourceId: 'osm_extract',
        areaId: 'gone-area',
        version,
        runId: uuidv7(),
        now: NOW,
        refs,
        commit: true,
      })
    await reconcile(daysAgo(20).toISOString(), [v.ref])
    await reconcile(daysAgo(6).toISOString(), [])
    await groupPost(v, '1011', 3)
    await evaluate()
    expect((await stateOf(v.venueId)).possibly_closed).toBeNull()

    const lenient = {
      ...DEFAULT_VENUE_TRUTH_CONFIG,
      closure: { ...DEFAULT_VENUE_TRUTH_CONFIG.closure, minWitnessWeight: 1.5 },
    }
    await evaluate(NOW, lenient)
    const [d] = await decisionsOf(v.venueId)
    expect(d!.witnessWeight).toBe(1.5)
    expect(d!.witnesses.map((w) => [w.family, w.weight, w.signals[0]!.kind])).toEqual([
      ['facebook:group:1011', 1, 'closure_hint'],
      [`osm:${v.ref}`, 0.5, 'not_seen'],
    ])
    // Listed again: the not_seen no longer counts, the flag lapses.
    await reconcile(daysAgo(1).toISOString(), [v.ref])
    await evaluate(NOW, lenient)
    expect((await decisionsOf(v.venueId))[0]).toMatchObject({
      outcome: 'cleared',
      reason: 'lapsed',
    })
  })
})

describe('the decision log is the truth', () => {
  test('rebuildVenueClosureState repairs the projection from the log', async () => {
    const v = await osmVenue('Rebuild Pitch')
    await groupPost(v, '1111', 4)
    await groupPost(v, '1122', 3)
    await evaluate()
    const before = await stateOf(v.venueId)
    await t.raw.execute(sql`
      update venue_closure_state set possibly_closed = false, since = null
      where venue_id = ${v.venueId}`)
    const r = await rebuildVenueClosureState(t.db, service, { now: NOW })
    expect(r.changed).toEqual([v.venueId])
    expect(await stateOf(v.venueId)).toEqual(before)
    expect((await rebuildVenueClosureState(t.db, service, { now: NOW })).changed).toEqual([])
  })

  test('concurrent evaluations append one decision', async () => {
    const v = await osmVenue('Race Pitch')
    await groupPost(v, '1211', 4)
    await groupPost(v, '1222', 3)
    await Promise.all([evaluate(), evaluate(), evaluate()])
    expect(await decisionsOf(v.venueId)).toHaveLength(1)
  })

  test('the trail pages newest first; unknown venues are not found', async () => {
    const v = await osmVenue('Paged Pitch')
    await groupPost(v, '1311', 6)
    await groupPost(v, '1322', 5)
    await evaluate()
    await groupPost(v, '1333', 2, { status: 'open' })
    await evaluate()
    const first = await listVenueClosureDecisions(t.db, service, v.venueId, { limit: 1 })
    expect(first.items.map((d) => d.outcome)).toEqual(['cleared'])
    expect(first.next).toBe(first.items[0]!.id)
    const second = await listVenueClosureDecisions(t.db, service, v.venueId, {
      limit: 1,
      before: first.next!,
    })
    expect(second.items.map((d) => d.outcome)).toEqual(['possibly_closed'])
    expect(second.next).toBeNull()
    await expect(listVenueClosureDecisions(t.db, service, uuidv7())).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(listVenueClosureDecisions(t.db, service, 'nope')).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(
      (await listVenueClosureDecisions(t.db, service, v.venueId, { before: 'x' })).items,
    ).toEqual([])
  })
})

describe('merges, other reasons and defaults', () => {
  test('a flag on a venue merged away moves to its canonical venue; rebuild skips the member', async () => {
    const member = await osmVenue('Member Pitch')
    const root = await osmVenue('Root Pitch')
    await groupPost(member, '1411', 4)
    await groupPost(member, '1422', 3)
    await evaluate()
    expect((await stateOf(member.venueId)).possibly_closed).toBe(true)
    await withVenueWriter(t.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId: member.venueId,
        intoVenueId: root.venueId,
        pairId: null,
        reason: 'operator',
        actor: service,
        now: NOW,
      }),
    )
    // The member's hints now speak for the canonical venue.
    await evaluate()
    expect((await stateOf(root.venueId)).possibly_closed).toBe(true)
    // A damaged row of the merged member is repaired from the log without a recompute.
    await t.raw.execute(sql`
      update venue_closure_state set possibly_closed = false, since = null
      where venue_id = ${member.venueId}`)
    const r = await rebuildVenueClosureState(t.db, service)
    expect(r.changed).toEqual([member.venueId])
  })

  test('a flag on a venue already possibly closed for another reason changes no status', async () => {
    const v = await osmVenue('Inquiry Pitch')
    // A Zalo inquiry answered "closed": a verifying source, so reported_closed already.
    const when = daysAgo(8).toISOString()
    await recordVenueObservations(
      t.db,
      service,
      v.venueId,
      [
        {
          source: 'zalo_inquiry',
          sourceRef: `inquiry:${v.venueId}`,
          observedAt: when,
          fetchedAt: when,
          evidenceKey: null,
          extractor: null,
          extractorConfidence: null,
          field: 'status',
          value: 'closed',
        },
      ],
      { now: daysAgo(8) },
    )
    expect((await stateOf(v.venueId)).status).toBe('possibly_closed')
    await groupPost(v, '1511', 4)
    await groupPost(v, '1522', 3)
    const r = await evaluate()
    expect((await stateOf(v.venueId)).possibly_closed).toBe(true)
    expect(r.statusChanges.map((c) => c.venueId)).not.toContain(v.venueId)
  })

  test('defaults: the current time and the default config', async () => {
    const r = await evaluateVenueClosures(t.db, service)
    expect(r.evaluated).toBeGreaterThanOrEqual(0)
    expect(await rebuildVenueClosureState(t.db, service)).toMatchObject({ changed: [] })
  })
})

describe('roles, grants and RLS', () => {
  async function denied(p: Promise<unknown>, what: string) {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    )
    expect(err, `${what} should be denied`).toBeInstanceOf(Error)
  }

  test('the decision log is append-only for scm_venue_writer', async () => {
    await withVenueWriter(t.db, service, (tx) =>
      tx.execute(sql`select count(*) from venue_closure_decisions`),
    )
    await denied(
      withVenueWriter(t.db, service, (tx) =>
        tx.execute(sql`update venue_closure_decisions set witness_weight = 9`),
      ),
      'update decisions',
    )
    await denied(
      withVenueWriter(t.db, service, (tx) => tx.execute(sql`delete from venue_closure_decisions`)),
      'delete decisions',
    )
    await denied(
      withVenueWriter(t.db, service, (tx) => tx.execute(sql`delete from venue_closure_state`)),
      'delete state',
    )
  })

  test('scm_venue_writer reads only the match columns the rule needs', async () => {
    await withVenueWriter(t.db, service, (tx) =>
      tx.execute(sql`select id, venue_id, ends_at from match_posts`),
    )
    await denied(
      withVenueWriter(t.db, service, (tx) => tx.execute(sql`select club_id from match_posts`)),
      'match_posts.club_id',
    )
    await denied(
      withVenueWriter(t.db, service, (tx) => tx.execute(sql`select host_score from match_results`)),
      'match_results.host_score',
    )
    await denied(
      withVenueWriter(t.db, service, (tx) =>
        tx.execute(sql`insert into crawl_change_events (dedupe_key) values ('x')`),
      ),
      'write crawl_change_events',
    )
  })

  test('the app role cannot see closure tables; the ops reader can', async () => {
    const u = await seedUser(t, 'Closure Reader')
    const club = await seedClub(t, 'Reader FC', u)
    await denied(
      withClub(t.db, ctxOf(club, u), (tx) =>
        tx.execute(sql`select count(*) from venue_closure_decisions`),
      ),
      'scm_app reads decisions',
    )
    await denied(
      withClub(t.db, ctxOf(club, u), (tx) =>
        tx.execute(sql`select count(*) from venue_closure_state`),
      ),
      'scm_app reads state',
    )
    const n = await withOpsRole(t.db, 'scm_ops_reader', (tx) =>
      tx.execute(sql`select count(*)::int as n from venue_closure_decisions`),
    )
    expect(firstRow<{ n: number }>(n).n).toBeGreaterThan(0)
  })

  test('constraints: outcome and reason agree; a contradiction only on contradicted', async () => {
    const v = await osmVenue('Check Pitch')
    const insert = (outcome: string, reason: string, contradiction: string | null) =>
      withVenueWriter(t.db, service, (tx) =>
        tx.execute(sql`
          insert into venue_closure_decisions (id, venue_id, outcome, reason, witness_weight,
            witnesses, contradiction, window_days, rule_version, decided_at)
          values (${uuidv7()}, ${v.venueId}, ${outcome}, ${reason}, 0, '[]'::jsonb,
            ${contradiction}::jsonb, 60, 'closure-v1', now())`),
      )
    await denied(insert('possibly_closed', 'lapsed', null), 'flag by lapse')
    await denied(insert('cleared', 'closure_hints', null), 'clear by hints')
    await denied(insert('cleared', 'contradicted', null), 'contradicted without contradiction')
    await denied(
      insert('cleared', 'lapsed', '{"kind":"checkin","id":"x","at":"2026-12-01T00:00:00Z"}'),
      'lapsed with contradiction',
    )
    await denied(insert('maybe', 'closure_hints', null), 'unknown outcome')
    await insert('cleared', 'lapsed', null)
  })
})
