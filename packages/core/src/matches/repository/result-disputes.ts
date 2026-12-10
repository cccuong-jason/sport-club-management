import {
  AppealResultDisputeInput as AppealResultDisputeInputSchema,
  DecideResultDisputeInput as DecideResultDisputeInputSchema,
  ResultDisputeListQuery as ResultDisputeListQuerySchema,
  type AppealResultDisputeInput,
  type DecideResultDisputeInput,
  type MatchSide,
  type ResultDisputeListQuery,
  type ResultDisputeStatus,
} from '@scm/contract'
import { and, asc, eq, inArray, lte, or } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { resultDisputeDecisions, resultDisputes } from '../../db/result-dispute-schema'
import { checkins, matchParticipants, matchPosts } from '../../db/schema-matches'
import { matchEvents } from '../../db/schema-settlement'
import { DomainError, type ClubContext } from '../../domain/context'
import {
  publishResultDisputeAppealed,
  publishResultDisputeDecided,
} from '../../notifications/producers/matches'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import {
  canAppeal,
  DEFAULT_RESULT_DISPUTE_CONFIG,
  finalizationDue,
  type DisputeClaim,
  type DisputeVerdict,
  type ResultDisputeConfig,
  type ResultDisputeState,
} from '../domain/result-dispute'
import { uuidv7 } from '../domain/uuidv7'
import { applyTimeouts, finalizeDisputedResult } from './matches'
import {
  applyDisputeCommand,
  lockDisputeOfMatch,
  toDisputeState,
  type DisputeRow,
} from './result-dispute-store'
import { withClubSystem, withMatchClub, withMatchSystem } from './tx'

/*
 * Disputed results (ADR 0041): what the clubs and the operators do with them.
 *
 * Clubs read their match's dispute and may appeal a first decision once. Operators (an
 * internal operator token) list the queue, read both sides' claims with the evidence, and
 * decide. Every write locks the match row first, like every other match command, so a
 * late confirmation by either club and an operator decision serialize: whichever commits
 * first wins and the other is refused with a code (`result_under_review`,
 * `dispute_not_open`). Replays return the same state and version with no new event.
 */

export type OperatorRef = { kind: 'operator'; id: string }

type PostRow = typeof matchPosts.$inferSelect

export type ResultClaimDto = {
  outcome: DisputeClaim['outcome']
  hostScore: number | null
  guestScore: number | null
  at: Date
}

export type ResultDisputeCoreDto = {
  id: string
  matchId: string
  status: ResultDisputeStatus
  openedAt: Date
  claims: { host: ResultClaimDto | null; guest: ResultClaimDto | null }
  decision: {
    round: 1 | 2
    verdict: 'result' | 'void'
    outcome: DisputeClaim['outcome'] | null
    hostScore: number | null
    guestScore: number | null
    reason: string
    decidedAt: Date
  } | null
  appealClosesAt: Date | null
  appeal: { side: MatchSide; reason: string; at: Date } | null
  settledAt: Date | null
  finalizedAt: Date | null
  version: number
}

export type ResultDisputeDto = ResultDisputeCoreDto & { viewerSide: MatchSide; canAppeal: boolean }

export type SideCheckinEvidenceDto = {
  players: number
  firstAt: Date | null
  lastAt: Date | null
  medianDistanceM: number | null
}

export type ResultDisputeOperatorDto = ResultDisputeCoreDto & {
  match: {
    status: PostRow['status']
    venueName: string
    startsAt: Date
    endsAt: Date
    depositAmount: number
    hostClubId: string
    hostClubName: string
    guestClubId: string
    guestClubName: string
  }
  evidence: { host: SideCheckinEvidenceDto; guest: SideCheckinEvidenceDto }
  events: Array<{
    id: string
    code: (typeof matchEvents.$inferSelect)['code']
    actor: (typeof matchEvents.$inferSelect)['actor']
    obligationId: string | null
    at: Date
    params: Record<string, string | number | boolean | null>
  }>
  decisions: Array<{
    round: 1 | 2
    verdict: 'result' | 'void'
    outcome: DisputeClaim['outcome'] | null
    hostScore: number | null
    guestScore: number | null
    reason: string
    decidedAt: Date
    operatorId: string
    note: string | null
  }>
}

export type ResultDisputeSummaryDto = {
  id: string
  matchId: string
  status: ResultDisputeStatus
  hostClubId: string
  guestClubId: string
  openedAt: Date
  decidedAt: Date | null
  appealedAt: Date | null
  appealClosesAt: Date | null
}

function coreDto(
  row: DisputeRow,
  s: ResultDisputeState = toDisputeState(row),
): ResultDisputeCoreDto {
  const d = s.decision
  return {
    id: row.id,
    matchId: row.matchId,
    status: s.status,
    openedAt: s.openedAt,
    claims: { host: s.claims.host, guest: s.claims.guest },
    decision: d
      ? {
          round: d.round,
          verdict: d.verdict,
          outcome: d.verdict === 'result' ? d.outcome : null,
          hostScore: d.verdict === 'result' ? d.hostScore : null,
          guestScore: d.verdict === 'result' ? d.guestScore : null,
          reason: d.reason,
          decidedAt: d.decidedAt,
        }
      : null,
    appealClosesAt: s.appealClosesAt,
    appeal: s.appeal,
    settledAt: s.settledAt,
    finalizedAt: s.finalizedAt,
    version: s.version,
  }
}

const sideOf = (r: Pick<PostRow, 'clubId' | 'guestClubId'>, clubId: string): MatchSide | null =>
  r.clubId === clubId ? 'host' : r.guestClubId === clubId ? 'guest' : null

/** The acting club's match, locked, with due timeouts (and finalizations) applied. */
async function lockOwnMatch(tx: Tx, ctx: ClubContext, matchId: string, now: Date) {
  const [row] = await tx
    .select()
    .from(matchPosts)
    .where(
      and(
        eq(matchPosts.id, matchId),
        or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)),
      ),
    )
    .for('update')
  if (!row) throw notFound('Match')
  const current = await applyTimeouts(tx, row, now)
  return { row: current, side: sideOf(current, ctx.clubId)! }
}

// ---------------------------------------------------------------------------
// Clubs

/** The dispute of one of the club's matches, as that club sees it. */
export async function getResultDispute(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<ResultDisputeDto> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { side } = await lockOwnMatch(tx, ctx, id, now)
    const dispute = await lockDisputeOfMatch(tx, id)
    if (!dispute) throw notFound('ResultDispute')
    const s = toDisputeState(dispute)
    return { ...coreDto(dispute, s), viewerSide: side, canAppeal: canAppeal(s, now) }
  })
}

/** Appeals a first decision, once per dispute, inside the appeal window (club admins). */
export async function appealResultDispute(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: AppealResultDisputeInput,
  now: Date = new Date(),
  cfg: ResultDisputeConfig = DEFAULT_RESULT_DISPUTE_CONFIG,
): Promise<ResultDisputeDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = AppealResultDisputeInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await lockOwnMatch(tx, ctx, id, now)
    const dispute = await lockDisputeOfMatch(tx, id)
    if (!dispute) throw notFound('ResultDispute')
    const r = await applyDisputeCommand(
      tx,
      row,
      dispute,
      { type: 'appeal', side, reason: input.reason },
      now,
      { actor: side, userId: ctx.userId },
      cfg,
    )
    if (r.event) {
      await publishResultDisputeAppealed(
        tx,
        row,
        {
          disputeId: dispute.id,
          appealedByClubId: ctx.clubId,
          reason: input.reason,
          actorUserId: ctx.userId,
        },
        now,
      )
    }
    return { ...coreDto(r.row, r.state), viewerSide: side, canAppeal: canAppeal(r.state, now) }
  })
}

// ---------------------------------------------------------------------------
// Operators

function assertOperator(operator: OperatorRef) {
  if (operator?.kind !== 'operator' || !operator.id) {
    throw new DomainError('forbidden', 'Operator role required')
  }
}

const QUEUE: ResultDisputeStatus[] = ['open', 'appealed']

/** The queue (open and appealed, oldest first) or every dispute in one status. */
export async function listResultDisputes(
  db: Database,
  operator: OperatorRef,
  rawQuery: ResultDisputeListQuery = {},
): Promise<ResultDisputeSummaryDto[]> {
  assertOperator(operator)
  const q = ResultDisputeListQuerySchema.parse(rawQuery)
  return withMatchSystem(db, (tx) =>
    tx
      .select({
        id: resultDisputes.id,
        matchId: resultDisputes.matchId,
        status: resultDisputes.status,
        hostClubId: resultDisputes.hostClubId,
        guestClubId: resultDisputes.guestClubId,
        openedAt: resultDisputes.openedAt,
        decidedAt: resultDisputes.decidedAt,
        appealedAt: resultDisputes.appealedAt,
        appealClosesAt: resultDisputes.appealClosesAt,
      })
      .from(resultDisputes)
      .where(q.status ? eq(resultDisputes.status, q.status) : inArray(resultDisputes.status, QUEUE))
      .orderBy(asc(resultDisputes.openedAt), asc(resultDisputes.id))
      .limit(q.limit),
  )
}

/** Finds a dispute's parties through the scanning role (ids only). */
async function partiesOf(db: Database, disputeId: string) {
  const id = assertId(disputeId, 'ResultDispute')
  const [found] = await withMatchSystem(db, (tx) =>
    tx
      .select({
        matchId: resultDisputes.matchId,
        hostClubId: resultDisputes.hostClubId,
        guestClubId: resultDisputes.guestClubId,
      })
      .from(resultDisputes)
      .where(eq(resultDisputes.id, id)),
  )
  if (!found) throw notFound('ResultDispute')
  return { id, ...found }
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return Math.round(s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2)
}

/** One side's check-ins at the match: how many players, when, how close (no identities). */
export function summarizeCheckins(
  rows: ReadonlyArray<{ userId: string; checkedInAt: Date; distanceM: number | null }>,
): SideCheckinEvidenceDto {
  const players = new Set(rows.map((r) => r.userId)).size
  const times = rows.map((r) => r.checkedInAt.getTime())
  return {
    players,
    firstAt: times.length ? new Date(Math.min(...times)) : null,
    lastAt: times.length ? new Date(Math.max(...times)) : null,
    medianDistanceM: median(rows.flatMap((r) => (r.distanceM === null ? [] : [r.distanceM]))),
  }
}

async function checkinsOf(tx: Tx, clubId: string, matchId: string) {
  return tx
    .select({
      userId: checkins.userId,
      checkedInAt: checkins.checkedInAt,
      distanceM: checkins.distanceM,
    })
    .from(checkins)
    .where(and(eq(checkins.clubId, clubId), eq(checkins.matchId, matchId)))
}

async function operatorView(
  db: Database,
  parties: Awaited<ReturnType<typeof partiesOf>>,
  now: Date,
): Promise<ResultDisputeOperatorDto> {
  // Host context: the match, the dispute, the log and the host's check-ins.
  const hostSide = await withClubSystem(db, parties.hostClubId, async (tx) => {
    const [row] = await tx
      .select()
      .from(matchPosts)
      .where(and(eq(matchPosts.id, parties.matchId), eq(matchPosts.clubId, parties.hostClubId)))
      .for('update')
    if (!row) throw notFound('ResultDispute')
    const match = await applyTimeouts(tx, row, now)
    const dispute = await lockDisputeOfMatch(tx, parties.matchId)
    if (!dispute) throw notFound('ResultDispute')
    const names = await tx
      .select({ side: matchParticipants.side, name: matchParticipants.clubName })
      .from(matchParticipants)
      .where(eq(matchParticipants.matchId, parties.matchId))
    const events = await tx
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, parties.matchId))
      .orderBy(asc(matchEvents.at), asc(matchEvents.id))
      .limit(500)
    const decisions = await tx
      .select()
      .from(resultDisputeDecisions)
      .where(eq(resultDisputeDecisions.disputeId, dispute.id))
      .orderBy(asc(resultDisputeDecisions.round))
    const host = await checkinsOf(tx, parties.hostClubId, parties.matchId)
    return { match, dispute, names, events, decisions, host }
  })
  // Guest context: check-ins are each club's own rows (RLS), so the guest's are read there.
  const guest = await withClubSystem(db, parties.guestClubId, (tx) =>
    checkinsOf(tx, parties.guestClubId, parties.matchId),
  )
  const { match, dispute, names, events, decisions, host } = hostSide
  const nameOf = (side: MatchSide) => names.find((n) => n.side === side)?.name ?? ''
  return {
    ...coreDto(dispute),
    match: {
      status: match.status,
      venueName: match.venueName,
      startsAt: match.startsAt,
      endsAt: match.endsAt,
      depositAmount: match.depositAmount,
      hostClubId: parties.hostClubId,
      hostClubName: nameOf('host'),
      guestClubId: parties.guestClubId,
      guestClubName: nameOf('guest'),
    },
    evidence: { host: summarizeCheckins(host), guest: summarizeCheckins(guest) },
    events: events.map((e) => ({
      id: e.id,
      code: e.code,
      actor: e.actor,
      obligationId: e.obligationId,
      at: e.at,
      params: e.params,
    })),
    decisions: decisions.map((d) => ({
      round: (d.round === 2 ? 2 : 1) as 1 | 2,
      verdict: d.verdict,
      outcome: d.outcome,
      hostScore: d.hostScore,
      guestScore: d.guestScore,
      reason: d.reason,
      decidedAt: d.decidedAt,
      operatorId: d.operatorId,
      note: d.note,
    })),
  }
}

/** Both sides' claims, their check-in evidence, the event log and every decision. */
export async function getResultDisputeForOperator(
  db: Database,
  operator: OperatorRef,
  disputeId: string,
  now: Date = new Date(),
): Promise<ResultDisputeOperatorDto> {
  assertOperator(operator)
  return operatorView(db, await partiesOf(db, disputeId), now)
}

/**
 * Decides a dispute: a result (outcome, scores both or neither) or a void, with a reason
 * code. A first decision is provisional until the appeal window passes; a decision after an
 * appeal is final at once and closes the match. Both clubs' admins are notified.
 */
export async function decideResultDispute(
  db: Database,
  operator: OperatorRef,
  disputeId: string,
  raw: DecideResultDisputeInput,
  now: Date = new Date(),
  cfg: ResultDisputeConfig = DEFAULT_RESULT_DISPUTE_CONFIG,
): Promise<ResultDisputeOperatorDto> {
  assertOperator(operator)
  const input = DecideResultDisputeInputSchema.parse(raw)
  const parties = await partiesOf(db, disputeId)
  const verdict: DisputeVerdict =
    input.verdict === 'void'
      ? { verdict: 'void' }
      : {
          verdict: 'result',
          outcome: input.outcome,
          hostScore: input.hostScore ?? null,
          guestScore: input.guestScore ?? null,
        }
  await withClubSystem(db, parties.hostClubId, async (tx) => {
    const [locked] = await tx
      .select()
      .from(matchPosts)
      .where(and(eq(matchPosts.id, parties.matchId), eq(matchPosts.clubId, parties.hostClubId)))
      .for('update')
    if (!locked) throw notFound('ResultDispute')
    const match = await applyTimeouts(tx, locked, now)
    const dispute = await lockDisputeOfMatch(tx, parties.matchId)
    if (!dispute) throw notFound('ResultDispute')
    const r = await applyDisputeCommand(
      tx,
      match,
      dispute,
      { type: 'decide', verdict, reason: input.reason },
      now,
      { actor: 'operator', operatorId: operator.id },
      cfg,
    )
    if (!r.event) return
    const d = r.state.decision!
    await tx.insert(resultDisputeDecisions).values({
      id: uuidv7(now.getTime()),
      disputeId: dispute.id,
      matchId: parties.matchId,
      hostClubId: parties.hostClubId,
      guestClubId: parties.guestClubId,
      round: d.round,
      verdict: d.verdict,
      outcome: d.verdict === 'result' ? d.outcome : null,
      hostScore: d.verdict === 'result' ? d.hostScore : null,
      guestScore: d.verdict === 'result' ? d.guestScore : null,
      reason: d.reason,
      note: input.note ?? null,
      operatorId: operator.id,
      decidedAt: now,
    })
    await publishResultDisputeDecided(
      tx,
      match,
      {
        disputeId: dispute.id,
        round: d.round,
        verdict: d.verdict,
        outcome: d.verdict === 'result' ? d.outcome : null,
        hostScore: d.verdict === 'result' ? d.hostScore : null,
        guestScore: d.verdict === 'result' ? d.guestScore : null,
        reason: d.reason,
        appealClosesAt: r.state.appealClosesAt,
      },
      now,
    )
    // After an appeal the decision is final at once: it closes the match now.
    if (finalizationDue(r.state, now)) await finalizeDisputedResult(tx, match, r.row, now)
  })
  return operatorView(db, parties, now)
}

/** Disputes whose round-1 decision is due to become final (the sweeper's scan). */
export async function findDueDisputeFinalizations(tx: Tx, now: Date, limit: number) {
  return tx
    .select({ id: resultDisputes.matchId, clubId: resultDisputes.hostClubId })
    .from(resultDisputes)
    .where(and(eq(resultDisputes.status, 'decided'), lte(resultDisputes.appealClosesAt, now)))
    .orderBy(asc(resultDisputes.appealClosesAt))
    .limit(limit)
}
