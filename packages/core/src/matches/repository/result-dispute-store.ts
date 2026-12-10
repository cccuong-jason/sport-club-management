import type { MatchEventActor, MatchEventCode, MatchSide } from '@scm/contract'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { resultDisputes } from '../../db/result-dispute-schema'
import type { matchPosts } from '../../db/schema-matches'
import { MatchError } from '../domain/errors'
import {
  decideDispute,
  DEFAULT_RESULT_DISPUTE_CONFIG,
  disputeEventParams,
  openDispute,
  type DisputeClaim,
  type DisputeCommand,
  type DisputeDecision,
  type ResultDisputeConfig,
  type ResultDisputeState,
} from '../domain/result-dispute'
import { uuidv7 } from '../domain/uuidv7'
import { appendMatchEvent } from './settlement'

/*
 * Storage of result disputes (ADR 0041): the projection row <-> the pure state, and one
 * place that applies a command (projection, version guard, match event). Callers hold the
 * match row lock, so the dispute row cannot move under them.
 */

export type DisputeRow = typeof resultDisputes.$inferSelect
type PostRow = typeof matchPosts.$inferSelect
type MatchRef = Pick<PostRow, 'id' | 'clubId' | 'guestClubId'>

function claimOf(
  outcome: DisputeRow['hostClaimOutcome'],
  hostScore: number | null,
  guestScore: number | null,
  at: Date | null,
): DisputeClaim | null {
  return outcome && at ? { outcome, hostScore, guestScore, at } : null
}

export function toDisputeState(r: DisputeRow): ResultDisputeState {
  let decision: DisputeDecision | null = null
  if (r.decisionRound !== null && r.decisionVerdict && r.decisionReason && r.decidedAt) {
    const base = {
      round: (r.decisionRound === 2 ? 2 : 1) as 1 | 2,
      reason: r.decisionReason,
      decidedAt: r.decidedAt,
    }
    decision =
      r.decisionVerdict === 'void'
        ? { verdict: 'void', ...base }
        : {
            verdict: 'result',
            outcome: r.decisionOutcome!,
            hostScore: r.decisionHostScore,
            guestScore: r.decisionGuestScore,
            ...base,
          }
  }
  return {
    status: r.status,
    openedAt: r.openedAt,
    claims: {
      host: claimOf(
        r.hostClaimOutcome,
        r.hostClaimHostScore,
        r.hostClaimGuestScore,
        r.hostClaimedAt,
      ),
      guest: claimOf(
        r.guestClaimOutcome,
        r.guestClaimHostScore,
        r.guestClaimGuestScore,
        r.guestClaimedAt,
      ),
    },
    decision,
    appealClosesAt: r.appealClosesAt,
    appeal:
      r.appealedBy && r.appealReason && r.appealedAt
        ? { side: r.appealedBy, reason: r.appealReason, at: r.appealedAt }
        : null,
    settledAt: r.settledAt,
    finalizedAt: r.finalizedAt,
    version: r.version,
  }
}

/** The projection columns of a state. */
export function disputeColumns(s: ResultDisputeState) {
  const d = s.decision
  const result = d?.verdict === 'result' ? d : null
  return {
    status: s.status,
    openedAt: s.openedAt,
    hostClaimOutcome: s.claims.host?.outcome ?? null,
    hostClaimHostScore: s.claims.host?.hostScore ?? null,
    hostClaimGuestScore: s.claims.host?.guestScore ?? null,
    hostClaimedAt: s.claims.host?.at ?? null,
    guestClaimOutcome: s.claims.guest?.outcome ?? null,
    guestClaimHostScore: s.claims.guest?.hostScore ?? null,
    guestClaimGuestScore: s.claims.guest?.guestScore ?? null,
    guestClaimedAt: s.claims.guest?.at ?? null,
    decisionRound: d?.round ?? null,
    decisionVerdict: d?.verdict ?? null,
    decisionOutcome: result?.outcome ?? null,
    decisionHostScore: result?.hostScore ?? null,
    decisionGuestScore: result?.guestScore ?? null,
    decisionReason: d?.reason ?? null,
    decidedAt: d?.decidedAt ?? null,
    appealClosesAt: s.appealClosesAt,
    appealedBy: s.appeal?.side ?? null,
    appealReason: s.appeal?.reason ?? null,
    appealedAt: s.appeal?.at ?? null,
    settledAt: s.settledAt,
    finalizedAt: s.finalizedAt,
    version: s.version,
  }
}

/** The match's dispute, locked; undefined when its result was never disputed. */
export async function lockDisputeOfMatch(tx: Tx, matchId: string): Promise<DisputeRow | undefined> {
  const [row] = await tx
    .select()
    .from(resultDisputes)
    .where(eq(resultDisputes.matchId, matchId))
    .for('update')
  return row
}

export type DisputeActor = {
  actor: MatchEventActor
  userId?: string | null
  operatorId?: string | null
}

/**
 * Opens the dispute of a match whose proposal was just countered: the earlier proposal is
 * one side's claim, the counter-report the other's. A dispute already open takes the new
 * claim instead (the clubs keep answering each other).
 */
export async function recordCounterClaim(
  tx: Tx,
  match: MatchRef & { guestClubId: string | null },
  earlier: { side: MatchSide; claim: DisputeClaim },
  counter: { side: MatchSide; claim: Omit<DisputeClaim, 'at'> },
  now: Date,
  who: DisputeActor,
): Promise<DisputeRow> {
  const existing = await lockDisputeOfMatch(tx, match.id)
  if (existing) {
    return (
      await applyDisputeCommand(
        tx,
        match,
        existing,
        { type: 'claim', side: counter.side, claim: counter.claim },
        now,
        who,
      )
    ).row
  }
  const state = openDispute(
    earlier,
    { side: counter.side, claim: { ...counter.claim, at: now } },
    now,
  )
  const [row] = await tx
    .insert(resultDisputes)
    .values({
      id: uuidv7(now.getTime()),
      matchId: match.id,
      hostClubId: match.clubId,
      guestClubId: match.guestClubId!,
      ...disputeColumns(state),
    })
    .returning()
  await appendMatchEvent(tx, match, {
    code: 'result_dispute_opened',
    actor: who.actor,
    at: now,
    actorUserId: who.userId ?? null,
    params: disputeEventParams('result_dispute_opened', state, null),
  })
  return row!
}

/**
 * Applies one command to a locked dispute: projection (version-guarded) and its match
 * event. Refusals throw MatchError; a replay changes nothing and returns event null.
 */
export async function applyDisputeCommand(
  tx: Tx,
  match: MatchRef,
  row: DisputeRow,
  cmd: DisputeCommand,
  now: Date,
  who: DisputeActor,
  cfg: ResultDisputeConfig = DEFAULT_RESULT_DISPUTE_CONFIG,
): Promise<{ row: DisputeRow; state: ResultDisputeState; event: MatchEventCode | null }> {
  const before = toDisputeState(row)
  const d = decideDispute(before, cmd, now, cfg)
  if (!d.ok) throw new MatchError(d.code)
  if (!d.event) return { row, state: before, event: null }
  const [updated] = await tx
    .update(resultDisputes)
    .set(disputeColumns(d.next))
    .where(and(eq(resultDisputes.id, row.id), eq(resultDisputes.version, row.version)))
    .returning()
  // The match row is locked, so the version cannot have moved; this guards against misuse.
  if (!updated) throw new MatchError('invalid_transition')
  await appendMatchEvent(tx, match, {
    code: d.event,
    actor: who.actor,
    at: now,
    actorUserId: who.userId ?? null,
    operatorId: who.actor === 'operator' ? (who.operatorId ?? 'operator') : null,
    params: disputeEventParams(d.event, d.next, cmd),
  })
  return { row: updated, state: d.next, event: d.event }
}

/**
 * A club reported or confirmed a result: refused while an operator's decision stands
 * (the clubs appeal instead), and a settled or final dispute closed the match anyway.
 */
export async function assertResultOpenToClubs(
  tx: Tx,
  matchId: string,
): Promise<DisputeRow | undefined> {
  const row = await lockDisputeOfMatch(tx, matchId)
  if (row && row.status !== 'open') {
    throw new MatchError(
      row.status === 'decided' || row.status === 'appealed'
        ? 'result_under_review'
        : 'dispute_not_open',
    )
  }
  return row
}
