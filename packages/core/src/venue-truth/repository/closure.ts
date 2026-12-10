import type { GeneratedNameLabel, SourceKind } from '@scm/contract'
import { and, desc, eq, lt, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { uuidv7 } from '../../db/uuidv7'
import { venueClosureDecisions, venueClosureState } from '../../db/venue-closure-schema'
import { venues } from '../../db/venue-schema'
import { notFound } from '../../repositories/guards'
import {
  DAY_MS,
  DEFAULT_VENUE_TRUTH_CONFIG,
  decideClosure,
  foldClosureDecisions,
  nextClosureDecision,
  type ClosureOutcome,
  type ClosureReason,
  type ClosureSignal,
  type ClosureSignalKind,
  type ClosureVerdict,
  type ClosureWitness,
  type SignalRef,
  type VenueTruthConfig,
} from '../domain'
import { recomputeVenue } from './truth'
import { iso, rowsOf, withVenueWriter, type VenueActor } from './tx'

/*
 * Closure hints feed venue truth (ADR 0040), as scm_venue_writer. evaluateVenueClosures()
 * gathers, per canonical venue, the signals of the window:
 *
 *   closure_hint   crawl_change_events of its references (ADR 0036);
 *   not_seen       crawl_item_events of a dataset that stopped listing one of its references
 *                  and still does not list it (crawl_source_items, ADR 0038);
 *   opening_hint   crawl_change_events: contradicts older hints;
 *   checkin        player check-ins (player_checkin observations): contradict older hints;
 *   verified_open  "open" from a verifying source (inquiry, owner, operator): contradicts;
 *   confirmed_match a played match at the venue with a confirmed result: contradicts.
 *
 * decideClosure() judges them; when the verdict differs from the venue's state, a decision
 * with its witnesses goes to the append-only log, the state projection follows and the venue
 * is recomputed (its status). Venues are evaluated when they have a hint in the window or are
 * flagged now (so a flag lapses when its hints age out). One transaction per venue, under an
 * advisory lock on the venue: two evaluations never append the same decision twice.
 */

export type ClosureEvaluationResult = {
  /** Canonical venues judged. */
  evaluated: number
  flagged: number
  cleared: number
  statusChanges: { venueId: string; from: string; to: string }[]
}

type SignalRow = {
  venue_id: string
  id: string
  kind: ClosureSignalKind
  source: string
  source_ref: string
  at: Date | string
  evidence_hash: string | null
}

const VERIFYING_OPEN = ['zalo_inquiry', 'owner', 'operator', 'operator_inquiry'] as const

const toSignal = (r: SignalRow): ClosureSignal => ({
  kind: r.kind,
  id: r.id,
  at: new Date(r.at),
  source: r.source as SourceKind,
  sourceRef: r.source_ref,
  evidenceHash: r.evidence_hash,
})

/** Hints of the window (closure, opening, not_seen) by canonical venue. */
async function windowHints(tx: Tx, since: Date, now: Date): Promise<SignalRow[]> {
  const from = since.toISOString()
  const to = now.toISOString()
  const changes = rowsOf<SignalRow>(
    await tx.execute(sql`
      select coalesce(v.merged_into_id, v.id) as venue_id, e.id, e.kind, e.source, e.source_ref,
        e.observed_at as at, e.evidence_hash
      from crawl_change_events e
      join venue_sources s on s.source::text = e.source and s.source_ref = e.source_ref
      join venues v on v.id = s.venue_id
      where e.kind in ('closure_hint', 'opening_hint')
        and e.observed_at > ${from}::timestamptz and e.observed_at <= ${to}::timestamptz`),
  )
  // A not_seen counts while its item is still not seen: the projection's version is the
  // version of the episode's not_seen event (later runs leave a not-seen row alone).
  const notSeen = rowsOf<SignalRow>(
    await tx.execute(sql`
      select coalesce(v.merged_into_id, v.id) as venue_id, e.id, 'not_seen' as kind,
        cs.candidate_source as source, e.item_ref as source_ref, e.version as at,
        null as evidence_hash
      from crawl_item_events e
      join crawl_source_items p on p.source_id = e.source_id and p.area_id = e.area_id
        and p.item_ref = e.item_ref and p.status = 'not_seen' and p.version = e.version
      join crawl_sources cs on cs.id = e.source_id
      join venue_sources s on s.source::text = cs.candidate_source and s.source_ref = e.item_ref
      join venues v on v.id = s.venue_id
      where e.event = 'not_seen'
        and e.version > ${from}::timestamptz and e.version <= ${to}::timestamptz`),
  )
  return [...changes, ...notSeen]
}

/** Contradictions of the window for some canonical venues (members included; never empty). */
async function windowContradictions(
  tx: Tx,
  venueIds: readonly string[],
  since: Date,
  now: Date,
): Promise<SignalRow[]> {
  const ids = sql.join(
    venueIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const from = since.toISOString()
  const to = now.toISOString()
  const verifying = sql.join(
    VERIFYING_OPEN.map((s) => sql`${s}`),
    sql`, `,
  )
  const observed = rowsOf<SignalRow>(
    await tx.execute(sql`
      select coalesce(v.merged_into_id, v.id) as venue_id, o.id,
        case when o.source = 'player_checkin' then 'checkin' else 'verified_open' end as kind,
        o.source::text as source, o.source_ref, o.observed_at as at, null as evidence_hash
      from venues v
      join observations o on o.venue_id = v.id
      where (v.id in (${ids}) or v.merged_into_id in (${ids}))
        and o.observed_at > ${from}::timestamptz and o.observed_at <= ${to}::timestamptz
        and (o.source = 'player_checkin'
          or (o.field = 'status' and o.value = '"open"'::jsonb
            and o.source::text in (${verifying})))`),
  )
  // A played match whose result the clubs confirmed: the pitch was in use at its end time.
  const matches = rowsOf<SignalRow>(
    await tx.execute(sql`
      select coalesce(v.merged_into_id, v.id) as venue_id, p.id, 'confirmed_match' as kind,
        'player_checkin' as source, 'match:' || p.id::text as source_ref, p.ends_at as at,
        null as evidence_hash
      from match_posts p
      join match_results r on r.match_id = p.id
      join venues v on v.id = p.venue_id
      where (v.id in (${ids}) or v.merged_into_id in (${ids}))
        and r.outcome = 'played' and r.confirmed_at is not null
        and p.ends_at > ${from}::timestamptz and p.ends_at <= ${to}::timestamptz`),
  )
  return [...observed, ...matches]
}

function group(rows: readonly SignalRow[]): Map<string, ClosureSignal[]> {
  const out = new Map<string, ClosureSignal[]>()
  for (const r of rows) {
    const list = out.get(r.venue_id)
    if (list) list.push(toSignal(r))
    else out.set(r.venue_id, [toSignal(r)])
  }
  return out
}

/** Judges every venue with a hint in the window or a flag, and records what changed. */
export async function evaluateVenueClosures(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; config?: VenueTruthConfig; batchSize?: number } = {},
): Promise<ClosureEvaluationResult> {
  const now = opts.now ?? new Date()
  const cfg = opts.config ?? DEFAULT_VENUE_TRUTH_CONFIG
  const batchSize = opts.batchSize ?? 200
  const since = new Date(now.getTime() - cfg.closure.windowDays * DAY_MS)
  const result: ClosureEvaluationResult = {
    evaluated: 0,
    flagged: 0,
    cleared: 0,
    statusChanges: [],
  }

  const { hints, flagged } = await withVenueWriter(db, actor, async (tx) => ({
    hints: await windowHints(tx, since, now),
    flagged: rowsOf<{ venue_id: string }>(
      await tx.execute(sql`
        select coalesce(v.merged_into_id, v.id) as venue_id
        from venue_closure_state s join venues v on v.id = s.venue_id
        where s.possibly_closed`),
    ),
  }))
  const byVenue = group(hints)
  const ids = [...new Set([...byVenue.keys(), ...flagged.map((f) => f.venue_id)])].sort()

  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize)
    const contra = group(
      await withVenueWriter(db, actor, (tx) => windowContradictions(tx, batch, since, now)),
    )
    for (const venueId of batch) {
      const signals = [...(byVenue.get(venueId) ?? []), ...(contra.get(venueId) ?? [])]
      const verdict = decideClosure(signals, now, cfg.closure)
      result.evaluated++
      const change = await withVenueWriter(db, actor, (tx) =>
        applyVerdict(tx, venueId, verdict, now, cfg),
      )
      if (!change) continue
      if (change.outcome === 'possibly_closed') result.flagged++
      else result.cleared++
      if (change.statusBefore !== change.statusAfter) {
        result.statusChanges.push({ venueId, from: change.statusBefore, to: change.statusAfter })
      }
    }
  }
  return result
}

/** Appends a decision and moves the state when the verdict changes the venue's flag. */
async function applyVerdict(
  tx: Tx,
  venueId: string,
  verdict: ClosureVerdict,
  now: Date,
  cfg: VenueTruthConfig,
): Promise<{ outcome: ClosureOutcome; statusBefore: string; statusAfter: string } | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`venue_closure:${venueId}`}, 0))`,
  )
  // Merged meanwhile: its canonical venue is judged instead (next run).
  const [live] = await tx
    .select({ mergedIntoId: venues.mergedIntoId })
    .from(venues)
    .where(eq(venues.id, venueId))
  if (!live || live.mergedIntoId !== null) return null
  const [current] = await tx
    .select({ possiblyClosed: venueClosureState.possiblyClosed })
    .from(venueClosureState)
    .where(eq(venueClosureState.venueId, venueId))
  const next = nextClosureDecision(current ?? null, verdict)
  if (!next) return null
  const id = uuidv7()
  await tx.insert(venueClosureDecisions).values({
    id,
    venueId,
    outcome: next.outcome,
    reason: next.reason,
    witnessWeight: verdict.witnessWeight,
    witnesses: verdict.witnesses,
    contradiction: next.reason === 'contradicted' ? verdict.contradiction : null,
    windowDays: cfg.closure.windowDays,
    ruleVersion: cfg.closure.ruleVersion,
    decidedAt: now,
  })
  const state = {
    possiblyClosed: next.outcome === 'possibly_closed',
    since: next.outcome === 'possibly_closed' ? now : null,
    lastDecisionId: id,
    updatedAt: now,
  }
  await tx
    .insert(venueClosureState)
    .values({ venueId, ...state })
    .onConflictDoUpdate({ target: venueClosureState.venueId, set: state })
  const r = await recomputeVenue(tx, venueId, now, { fields: [], config: cfg })
  return { outcome: next.outcome, statusBefore: r.statusBefore, statusAfter: r.truth.status }
}

/**
 * Rebuilds venue_closure_state from the decision log (the log is the truth; the projection
 * can be repaired from it at any time). Returns the venues whose row changed; their status is
 * recomputed.
 */
export async function rebuildVenueClosureState(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; config?: VenueTruthConfig } = {},
): Promise<{ venues: number; changed: string[] }> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    const log = await tx
      .select({
        id: venueClosureDecisions.id,
        venueId: venueClosureDecisions.venueId,
        outcome: venueClosureDecisions.outcome,
        decidedAt: venueClosureDecisions.decidedAt,
      })
      .from(venueClosureDecisions)
    const folded = foldClosureDecisions(
      log.map((d) => ({ ...d, outcome: d.outcome as ClosureOutcome })),
    )
    const stored = new Map(
      (
        await tx
          .select({
            venueId: venueClosureState.venueId,
            possiblyClosed: venueClosureState.possiblyClosed,
            since: venueClosureState.since,
            lastDecisionId: venueClosureState.lastDecisionId,
          })
          .from(venueClosureState)
      ).map((s) => [s.venueId, s]),
    )
    const changed: string[] = []
    for (const s of folded) {
      const cur = stored.get(s.venueId)
      if (
        cur &&
        cur.possiblyClosed === s.possiblyClosed &&
        cur.lastDecisionId === s.lastDecisionId &&
        iso(cur.since) === iso(s.since)
      ) {
        continue
      }
      const row = {
        possiblyClosed: s.possiblyClosed,
        since: s.since,
        lastDecisionId: s.lastDecisionId,
        updatedAt: now,
      }
      await tx
        .insert(venueClosureState)
        .values({ venueId: s.venueId, ...row })
        .onConflictDoUpdate({ target: venueClosureState.venueId, set: row })
      changed.push(s.venueId)
    }
    for (const venueId of changed) {
      const [v] = await tx
        .select({ mergedIntoId: venues.mergedIntoId })
        .from(venues)
        .where(eq(venues.id, venueId))
      if (v && v.mergedIntoId === null) {
        await recomputeVenue(tx, venueId, now, { fields: [], config: opts.config })
      }
    }
    return { venues: folded.length, changed }
  })
}

export type ClosureDecisionView = {
  id: string
  venueId: string
  outcome: ClosureOutcome
  reason: ClosureReason
  witnessWeight: number
  witnesses: ClosureWitness[]
  contradiction: SignalRef | null
  windowDays: number
  ruleVersion: string
  decidedAt: string
}

/** The decision trail of one venue, newest first (operators). */
export async function listVenueClosureDecisions(
  db: Database,
  actor: VenueActor,
  venueId: string,
  q: { before?: string; limit?: number } = {},
): Promise<{ items: ClosureDecisionView[]; next: string | null }> {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!UUID.test(venueId)) throw notFound('Venue')
  if (q.before !== undefined && !UUID.test(q.before)) return { items: [], next: null }
  const limit = Math.max(1, Math.min(100, Math.floor(q.limit ?? 20)))
  const rows = await withVenueWriter(db, actor, async (tx) => {
    const [venue] = await tx.select({ id: venues.id }).from(venues).where(eq(venues.id, venueId))
    if (!venue) throw notFound('Venue')
    return tx
      .select()
      .from(venueClosureDecisions)
      .where(
        and(
          eq(venueClosureDecisions.venueId, venueId),
          q.before ? lt(venueClosureDecisions.id, q.before) : undefined,
        ),
      )
      .orderBy(desc(venueClosureDecisions.id))
      .limit(limit + 1)
  })
  const page = rows.slice(0, limit)
  return {
    items: page.map((r) => ({
      id: r.id,
      venueId: r.venueId,
      outcome: r.outcome as ClosureOutcome,
      reason: r.reason as ClosureReason,
      witnessWeight: r.witnessWeight,
      // Written by applyVerdict from the domain types; jsonb gives them back as stored.
      witnesses: r.witnesses as ClosureWitness[],
      contradiction: (r.contradiction ?? null) as SignalRef | null,
      windowDays: r.windowDays,
      ruleVersion: r.ruleVersion,
      decidedAt: r.decidedAt.toISOString(),
    })),
    next: rows.length > limit ? page[page.length - 1]!.id : null,
  }
}

export type FlaggedVenueView = {
  venueId: string
  slug: string
  /** Empty for a generated venue: render nameLabel (ADR 0040). */
  displayName: string
  nameLabel: GeneratedNameLabel | null
  since: string
  lastDecisionId: string
}

/**
 * The closure review queue of the ops portal (ADR 0044): venues the closure rule flags as
 * possibly closed, longest flagged first, keyset-paginated on (since, venue id). Merged
 * members are left out: their canonical venue carries the flag.
 */
export async function listFlaggedClosures(
  db: Database,
  actor: VenueActor,
  q: { cursor?: string; limit?: number } = {},
): Promise<{ items: FlaggedVenueView[]; nextCursor: string | null }> {
  const limit = Math.max(1, Math.min(100, Math.floor(q.limit ?? 50)))
  let after: [string, string] | null = null
  if (q.cursor) {
    const [since, id] = q.cursor.split('_')
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!since || !id || !UUID.test(id) || Number.isNaN(Date.parse(since))) {
      return { items: [], nextCursor: null }
    }
    after = [new Date(since).toISOString(), id]
  }
  const rows = await withVenueWriter(db, actor, (tx) =>
    tx
      .select({
        venueId: venueClosureState.venueId,
        slug: venues.slug,
        displayName: venues.displayName,
        nameLabel: venues.nameLabel,
        since: venueClosureState.since,
        lastDecisionId: venueClosureState.lastDecisionId,
      })
      .from(venueClosureState)
      .innerJoin(venues, eq(venues.id, venueClosureState.venueId))
      .where(
        and(
          eq(venueClosureState.possiblyClosed, true),
          sql`${venues.mergedIntoId} is null`,
          after
            ? sql`(${venueClosureState.since}, ${venueClosureState.venueId}) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : undefined,
        ),
      )
      .orderBy(venueClosureState.since, venueClosureState.venueId)
      .limit(limit + 1),
  )
  const page = rows.slice(0, limit).map((r) => ({
    ...r,
    nameLabel: (r.nameLabel as GeneratedNameLabel | null) ?? null,
    since: r.since!.toISOString(),
  }))
  const last = page[page.length - 1]
  return {
    items: page,
    nextCursor: rows.length > limit && last ? `${last.since}_${last.venueId}` : null,
  }
}
