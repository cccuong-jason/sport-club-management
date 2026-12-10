import type { VenueMergeEvent, VenueMergeReason } from '@scm/contract'
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  venueMatchLabels,
  venueMatchPairs,
  venueMergeEvents,
} from '../../db/venue-resolution-schema'
import { venues } from '../../db/venue-schema'
import { onVenueMerged } from '../../seo/repository/pages'
import { recomputeVenue } from '../../venue-truth/repository/truth'
import { iso, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import { foldMergeLog, mergedIntoMap, type MergeLogEvent } from '../domain'
import { loadMatchEntities } from './entities'
import { VenueResolutionError } from './errors'

/*
 * The merge log (ADR 0037). A merge appends an event and folds the absorbed venue (and
 * everything already merged into it) into the survivor; a split appends an event that undoes
 * one merge and rebuilds the projection from the whole log. Observations are never moved:
 * recomputing the canonical venue reads its members' observations too.
 */

export type MergeEventRow = typeof venueMergeEvents.$inferSelect

/** Merges and splits serialize on one transaction lock: the projection is one structure. */
export async function lockMergeLog(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('venue_merge_log', 0))`)
}

export const actorName = (actor: VenueActor) => `${actor.kind}:${actor.id}`

export function toMergeEvent(e: MergeEventRow): VenueMergeEvent {
  return {
    id: e.id,
    kind: e.kind as VenueMergeEvent['kind'],
    fromVenueId: e.fromVenueId,
    intoVenueId: e.intoVenueId,
    undoesEventId: e.undoesEventId,
    pairId: e.pairId,
    reason: e.reason as VenueMergeReason,
    actor: e.actor,
    createdAt: iso(e.createdAt)!,
  }
}

/**
 * The venue that stays when two merge: the one more sources point at, then the one with a
 * precise pin, then the older one, then the smaller id (deterministic).
 */
export async function chooseSurvivor(tx: Tx, a: string, b: string): Promise<[string, string]> {
  const rows = await tx
    .select({
      id: venues.id,
      createdAt: venues.createdAt,
      pinned: sql<boolean>`"venues"."location" is not null`,
      // Qualified by hand: drizzle renders a lone-table column unqualified, which the
      // subquery's own `id` columns would capture.
      sources: sql<number>`(select count(*) from venue_sources s join venues m on m.id = s.venue_id
        where m.id = "venues"."id" or m.merged_into_id = "venues"."id")`.mapWith(Number),
    })
    .from(venues)
    .where(inArray(venues.id, [a, b]))
  const [x, y] = rows.sort(
    (p, q) =>
      q.sources - p.sources ||
      Number(q.pinned) - Number(p.pinned) ||
      p.createdAt.getTime() - q.createdAt.getTime() ||
      (p.id < q.id ? -1 : 1),
  )
  return [x!.id, y!.id]
}

export type MergeInput = {
  fromVenueId: string
  intoVenueId: string
  pairId: string | null
  reason: Exclude<VenueMergeReason, 'split'>
  actor: VenueActor
  note?: string | null
  score?: number | null
  matcherVersion?: string | null
  now: Date
}

/**
 * Merges `from` into `into` inside the caller's writer transaction. Both must be live
 * (`venue_match_stale` otherwise). Locks both venue rows in id order, appends the event,
 * points `from` and its members at `into`, supersedes `from`'s other open pairs and
 * recomputes `into` from all its observations.
 */
export async function mergeInTx(tx: Tx, m: MergeInput): Promise<MergeEventRow> {
  await lockMergeLog(tx)
  const rows = await tx
    .select({ id: venues.id, mergedIntoId: venues.mergedIntoId })
    .from(venues)
    .where(inArray(venues.id, [m.fromVenueId, m.intoVenueId]))
    .orderBy(asc(venues.id))
    .for('update')
  if (rows.length !== 2 || rows.some((r) => r.mergedIntoId !== null)) {
    throw new VenueResolutionError('venue_match_stale')
  }
  const [event] = await tx
    .insert(venueMergeEvents)
    .values({
      kind: 'merge',
      fromVenueId: m.fromVenueId,
      intoVenueId: m.intoVenueId,
      pairId: m.pairId,
      reason: m.reason,
      actor: actorName(m.actor),
      note: m.note ?? null,
      score: m.score ?? null,
      matcherVersion: m.matcherVersion ?? null,
      createdAt: m.now,
    })
    .returning()
  await tx
    .update(venues)
    .set({ mergedIntoId: m.intoVenueId, updatedAt: m.now })
    .where(or(eq(venues.id, m.fromVenueId), eq(venues.mergedIntoId, m.fromVenueId)))
  await tx
    .update(venueMatchPairs)
    .set({ status: 'superseded', updatedAt: m.now })
    .where(
      and(
        eq(venueMatchPairs.status, 'open'),
        or(
          eq(venueMatchPairs.venueAId, m.fromVenueId),
          eq(venueMatchPairs.venueBId, m.fromVenueId),
        ),
        m.pairId ? ne(venueMatchPairs.id, m.pairId) : undefined,
      ),
    )
  // The member's URL now redirects to the survivor (ADR 0043).
  await onVenueMerged(tx, m.fromVenueId, m.intoVenueId, m.now)
  await recomputeVenue(tx, m.intoVenueId, m.now)
  return event!
}

/**
 * Rebuilds venues.merged_into_id from the whole merge log (inside the caller's transaction)
 * and returns the venues whose canonical venue changed, plus the canonical venues before and
 * after (which need a recompute).
 */
export async function rebuildProjectionInTx(
  tx: Tx,
  now: Date,
): Promise<{ changed: string[]; roots: string[]; rejected: string[] }> {
  const log = await tx
    .select({
      id: venueMergeEvents.id,
      kind: venueMergeEvents.kind,
      fromVenueId: venueMergeEvents.fromVenueId,
      intoVenueId: venueMergeEvents.intoVenueId,
      undoesEventId: venueMergeEvents.undoesEventId,
    })
    .from(venueMergeEvents)
    .orderBy(asc(venueMergeEvents.createdAt), asc(venueMergeEvents.id))
  const fold = foldMergeLog(
    log.map((e): MergeLogEvent =>
      e.kind === 'merge'
        ? { id: e.id, kind: 'merge', fromVenueId: e.fromVenueId, intoVenueId: e.intoVenueId }
        : {
            id: e.id,
            kind: 'split',
            undoesEventId: e.undoesEventId!,
            fromVenueId: e.fromVenueId,
            intoVenueId: e.intoVenueId,
          },
    ),
  )
  const target = mergedIntoMap(fold)
  const current = await tx
    .select({ id: venues.id, mergedIntoId: venues.mergedIntoId })
    .from(venues)
    .where(sql`${venues.mergedIntoId} is not null`)
  const before = new Map(current.map((r) => [r.id, r.mergedIntoId!]))
  const changed = new Set<string>()
  for (const [id, into] of before) if (target.get(id) !== into) changed.add(id)
  for (const [id, into] of target) if (before.get(id) !== into) changed.add(id)
  const roots = new Set<string>()
  for (const id of changed) {
    const next = target.get(id) ?? null
    const prev = before.get(id) ?? null
    if (prev) roots.add(prev)
    roots.add(next ?? id)
    await tx.update(venues).set({ mergedIntoId: next, updatedAt: now }).where(eq(venues.id, id))
    if (next) await onVenueMerged(tx, id, next, now)
  }
  return { changed: [...changed].sort(), roots: [...roots].sort(), rejected: fold.rejected }
}

/** Recomputes canonical venues (each live one once). */
async function recomputeRoots(tx: Tx, roots: readonly string[], now: Date) {
  if (roots.length === 0) return
  const live = await tx
    .select({ id: venues.id })
    .from(venues)
    .where(and(inArray(venues.id, [...roots]), isNull(venues.mergedIntoId)))
    .orderBy(asc(venues.id))
  for (const { id } of live) await recomputeVenue(tx, id, now)
}

/**
 * Operator: undo one merge. The absorbed venue (with whatever was merged into it before) is
 * its own venue again, both sides are recomputed, the pair is kept apart for good (a
 * cannot-link for the dedupe job) and the decision is stored as a `different` label.
 */
export async function splitVenueMerge(
  db: Database,
  actor: VenueActor,
  eventId: string,
  opts: { note?: string | null; now?: Date } = {},
): Promise<{ event: MergeEventRow; pairId: string | null }> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    await lockMergeLog(tx)
    const [merge] = await tx
      .select()
      .from(venueMergeEvents)
      .where(and(eq(venueMergeEvents.id, eventId), eq(venueMergeEvents.kind, 'merge')))
    if (!merge) throw new VenueResolutionError('venue_merge_not_found')
    const [undone] = await tx
      .select({ id: venueMergeEvents.id })
      .from(venueMergeEvents)
      .where(eq(venueMergeEvents.undoesEventId, eventId))
    if (undone) throw new VenueResolutionError('venue_merge_already_split')

    const [event] = await tx
      .insert(venueMergeEvents)
      .values({
        kind: 'split',
        fromVenueId: merge.fromVenueId,
        intoVenueId: merge.intoVenueId,
        undoesEventId: merge.id,
        pairId: merge.pairId,
        reason: 'split',
        actor: actorName(actor),
        note: opts.note ?? null,
        createdAt: now,
      })
      .returning()
    const { roots } = await rebuildProjectionInTx(tx, now)
    await recomputeRoots(tx, roots, now)

    const [a, b] = [merge.fromVenueId, merge.intoVenueId].sort() as [string, string]
    let pairId = merge.pairId
    if (pairId) {
      await tx
        .update(venueMatchPairs)
        .set({
          status: 'kept_separate',
          decidedBy: actorName(actor),
          decidedAt: now,
          updatedAt: now,
        })
        .where(eq(venueMatchPairs.id, pairId))
    } else {
      const [pair] = await tx
        .select({ id: venueMatchPairs.id })
        .from(venueMatchPairs)
        .where(and(eq(venueMatchPairs.venueAId, a), eq(venueMatchPairs.venueBId, b)))
      pairId = pair?.id ?? null
    }
    const snapshot = await loadMatchEntities(tx, [a, b])
    await tx.insert(venueMatchLabels).values({
      venueAId: a,
      venueBId: b,
      label: 'different',
      source: 'operator_split',
      actor: actorName(actor),
      pairId,
      mergeEventId: event!.id,
      matcherVersion: merge.matcherVersion ?? 'unknown',
      score: merge.score,
      entityA: snapshot.find((e) => e.id === a) ?? { id: a },
      entityB: snapshot.find((e) => e.id === b) ?? { id: b },
      note: opts.note ?? null,
      createdAt: now,
    })
    return { event: event!, pairId }
  })
}

/**
 * Rebuilds the merge projection from the log for every venue and recomputes the canonical
 * venues that changed. Idempotent: on a consistent database it changes nothing.
 */
export async function rebuildVenueMerges(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date } = {},
): Promise<{ changed: number; recomputed: number; rejected: number }> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    await lockMergeLog(tx)
    const r = await rebuildProjectionInTx(tx, now)
    await recomputeRoots(tx, r.roots, now)
    return { changed: r.changed.length, recomputed: r.roots.length, rejected: r.rejected.length }
  })
}
