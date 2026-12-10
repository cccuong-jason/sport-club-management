import type { DisputeResolution, MatchEventCode } from '@scm/contract'
import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm'
import type { Database } from '../db/client'
import { matchPosts, matchResults } from '../db/schema-matches'
import { settlementObligations } from '../db/schema-settlement'
import { DomainError } from '../domain/context'
import { notFound } from '../repositories/guards'
import { HOUR_MS, MATCH_RULES } from './domain/rules'
import { applyTimeouts } from './repository/matches'
import { findDueDisputeFinalizations } from './repository/result-disputes'
import { applyObligationCommand } from './repository/settlement'
import { withClubSystem, withMatchSystem } from './repository/tx'

/*
 * The deadline sweeper (ADR 0026). Deadlines also apply lazily whenever a
 * match is touched (ADR 0024); the sweeper makes sure they apply even when
 * nobody looks, so reputation and notifications follow the clock.
 *
 * Two steps, so that no code path sees other clubs' data:
 * 1. findSweepWork runs as scm_match_system, which may read only ids, statuses
 *    and deadlines (column grants), and returns what is due.
 * 2. runSweepItem acts on one item as scm_app in the host club's context,
 *    with the row locked, through the same code as user requests. It is
 *    idempotent: an item that is no longer due (already handled, retried,
 *    handled lazily by a request) changes nothing and reports `noop`.
 */

export const SWEEP_KINDS = [
  'close_acceptance',
  'expire_unpaid_deposit',
  'auto_confirm_result',
  'mark_obligation_overdue',
  'finalize_result_dispute',
] as const
export type SweepKind = (typeof SWEEP_KINDS)[number]

export type SweepItem = {
  kind: SweepKind
  /** Match id, or obligation id for mark_obligation_overdue. */
  id: string
  /** The match's host club: the context the action runs in. */
  clubId: string
}

/** The event a sweep item emits when it changes something. */
export const SWEEP_EVENT: Record<SweepKind, MatchEventCode> = {
  close_acceptance: 'match_acceptance_closed',
  expire_unpaid_deposit: 'match_deposit_expired',
  auto_confirm_result: 'match_result_auto_confirmed',
  mark_obligation_overdue: 'settlement_obligation_overdue',
  finalize_result_dispute: 'result_dispute_finalized',
}

export type SweepOutcome = { item: SweepItem; event: MatchEventCode | null }

/** Everything due at `now`, oldest deadline first, at most `limit` per kind. */
export async function findSweepWork(db: Database, now: Date, limit = 500): Promise<SweepItem[]> {
  const acceptCutoff = new Date(now.getTime() + MATCH_RULES.acceptCutoffBeforeStartHours * HOUR_MS)
  const confirmBefore = new Date(now.getTime() - MATCH_RULES.resultConfirmHours * HOUR_MS)
  return withMatchSystem(db, async (tx) => {
    const closing = await tx
      .select({ id: matchPosts.id, clubId: matchPosts.clubId })
      .from(matchPosts)
      .where(
        and(inArray(matchPosts.status, ['draft', 'open']), lte(matchPosts.startsAt, acceptCutoff)),
      )
      .orderBy(asc(matchPosts.startsAt))
      .limit(limit)
    const unpaid = await tx
      .select({ id: matchPosts.id, clubId: matchPosts.clubId })
      .from(matchPosts)
      .where(and(eq(matchPosts.status, 'pending_deposit'), lte(matchPosts.depositDueAt, now)))
      .orderBy(asc(matchPosts.depositDueAt))
      .limit(limit)
    const results = await tx
      .select({ id: matchPosts.id, clubId: matchPosts.clubId })
      .from(matchResults)
      .innerJoin(matchPosts, eq(matchPosts.id, matchResults.matchId))
      .where(
        and(
          isNull(matchResults.confirmedAt),
          eq(matchResults.disputed, false),
          eq(matchPosts.status, 'confirmed'),
          lte(matchResults.proposedAt, confirmBefore),
          lte(matchPosts.endsAt, confirmBefore),
        ),
      )
      .orderBy(asc(matchResults.proposedAt))
      .limit(limit)
    const overdue = await tx
      .select({ id: settlementObligations.id, clubId: settlementObligations.hostClubId })
      .from(settlementObligations)
      .where(
        and(
          eq(settlementObligations.status, 'pending'),
          isNull(settlementObligations.overdueAt),
          isNull(settlementObligations.markedPaidAt),
          lte(settlementObligations.dueAt, now),
        ),
      )
      .orderBy(asc(settlementObligations.dueAt))
      .limit(limit)
    // Round-1 dispute decisions whose appeal window passed (ADR 0041).
    const disputes = await findDueDisputeFinalizations(tx, now, limit)
    return [
      ...closing.map((r) => ({ kind: 'close_acceptance' as const, ...r })),
      ...unpaid.map((r) => ({ kind: 'expire_unpaid_deposit' as const, ...r })),
      ...results.map((r) => ({ kind: 'auto_confirm_result' as const, ...r })),
      ...overdue.map((r) => ({ kind: 'mark_obligation_overdue' as const, ...r })),
      ...disputes.map((r) => ({ kind: 'finalize_result_dispute' as const, ...r })),
    ]
  })
}

/**
 * Applies one due item in its host club's context. Returns the event it
 * emitted, or null when there was nothing (left) to do.
 */
export async function runSweepItem(
  db: Database,
  item: SweepItem,
  now: Date,
): Promise<SweepOutcome> {
  return withClubSystem(db, item.clubId, async (tx) => {
    if (item.kind === 'mark_obligation_overdue') {
      const [row] = await tx
        .select()
        .from(settlementObligations)
        .where(
          and(
            eq(settlementObligations.id, item.id),
            eq(settlementObligations.hostClubId, item.clubId),
          ),
        )
        .for('update')
      if (!row) return { item, event: null }
      const updated = await applyObligationCommand(tx, row, 'system', { type: 'mark_overdue' }, now)
      return { item, event: updated.version !== row.version ? SWEEP_EVENT[item.kind] : null }
    }
    const [row] = await tx
      .select()
      .from(matchPosts)
      .where(and(eq(matchPosts.id, item.id), eq(matchPosts.clubId, item.clubId)))
      .for('update')
    if (!row) return { item, event: null }
    const after = await applyTimeouts(tx, row, now)
    if (after.status === row.status) return { item, event: null }
    const event: MatchEventCode =
      row.status === 'confirmed'
        ? item.kind === 'finalize_result_dispute' || after.status === 'voided'
          ? 'result_dispute_finalized'
          : 'match_result_auto_confirmed'
        : row.status === 'pending_deposit'
          ? 'match_deposit_expired'
          : 'match_acceptance_closed'
    return { item, event }
  })
}

/** One full pass, in-process: find everything due and apply it (tests, CLI, small deployments). */
export async function sweepOnce(db: Database, now: Date, limit = 500): Promise<SweepOutcome[]> {
  const out: SweepOutcome[] = []
  for (const item of await findSweepWork(db, now, limit))
    out.push(await runSweepItem(db, item, now))
  return out
}

/**
 * An operator ends a dispute (internal operator token). The obligation is
 * found through the scanning role, then changed in its host club's context.
 */
export async function operatorResolveObligation(
  db: Database,
  operator: { kind: 'operator'; id: string },
  obligationId: string,
  outcome: DisputeResolution,
  now: Date = new Date(),
): Promise<{ id: string; status: string; version: number }> {
  if (operator.kind !== 'operator') throw new DomainError('forbidden', 'Operator role required')
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!UUID.test(obligationId)) throw notFound('Obligation')
  const [found] = await withMatchSystem(db, (tx) =>
    tx
      .select({ clubId: settlementObligations.hostClubId })
      .from(settlementObligations)
      .where(eq(settlementObligations.id, obligationId)),
  )
  if (!found) throw notFound('Obligation')
  return withClubSystem(db, found.clubId, async (tx) => {
    const [row] = await tx
      .select()
      .from(settlementObligations)
      .where(eq(settlementObligations.id, obligationId))
      .for('update')
    if (!row) throw notFound('Obligation')
    const updated = await applyObligationCommand(
      tx,
      row,
      'operator',
      { type: 'resolve_dispute', outcome },
      now,
      { operatorId: operator.id },
    )
    return { id: updated.id, status: updated.status, version: updated.version }
  })
}
