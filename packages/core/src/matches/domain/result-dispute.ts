import {
  isDecisionReasonAllowed,
  type MatchEventCode,
  type MatchOutcome,
  type MatchProblemCode,
  type MatchSide,
  type ResultAppealReason,
  type ResultDecisionReason,
  type ResultDisputeStatus,
  type ResultDisputeVerdict,
} from '@scm/contract'
import { z } from 'zod'
import { HOUR_MS } from './rules'

/*
 * Disputed results (ADR 0041), as a pure state machine. The repository holds the match
 * row lock and stores what this returns; every rule lives here.
 *
 *   open ──claim(side)──> open                 (a club changes its claim)
 *   open ──settle(side)──> settled             (the clubs agreed; the match closes as agreed)
 *   open ──decide(round 1)──> decided ──appeal(side)──> appealed ──decide(round 2)──> decided*
 *                                │                                                    │
 *                                └──finalize (appeal window passed)──> final <────────┘
 *   (* a round-2 decision has no appeal window and finalizes in the same transaction)
 *
 * Only `final` closes the match, so its effects (deposit settlement, reliability, level
 * rating) apply once. Every command is idempotent: a replay returns ok with no event.
 */

/** Tunables of the dispute flow (ADR 0041). The config registry may override them. */
export const ResultDisputeConfig = z.object({
  /** How long either club may appeal a first decision. */
  appealWindowHours: z.number().int().min(1).max(720),
})
export type ResultDisputeConfig = z.infer<typeof ResultDisputeConfig>

export const DEFAULT_RESULT_DISPUTE_CONFIG: ResultDisputeConfig = ResultDisputeConfig.parse({
  appealWindowHours: 72,
})

export type DisputeClaim = {
  outcome: MatchOutcome
  hostScore: number | null
  guestScore: number | null
  at: Date
}

export type DisputeVerdict =
  | {
      verdict: 'result'
      outcome: MatchOutcome
      hostScore: number | null
      guestScore: number | null
    }
  | { verdict: 'void' }

export type DisputeDecision = DisputeVerdict & {
  round: 1 | 2
  reason: ResultDecisionReason
  decidedAt: Date
}

export type DisputeAppeal = { side: MatchSide; reason: ResultAppealReason; at: Date }

export type ResultDisputeState = {
  status: ResultDisputeStatus
  openedAt: Date
  claims: { host: DisputeClaim | null; guest: DisputeClaim | null }
  decision: DisputeDecision | null
  appealClosesAt: Date | null
  appeal: DisputeAppeal | null
  settledAt: Date | null
  finalizedAt: Date | null
  version: number
}

export type DisputeCommand =
  | { type: 'claim'; side: MatchSide; claim: Omit<DisputeClaim, 'at'> }
  | { type: 'settle'; side: MatchSide }
  | { type: 'decide'; verdict: DisputeVerdict; reason: ResultDecisionReason }
  | { type: 'appeal'; side: MatchSide; reason: ResultAppealReason }
  | { type: 'finalize' }

export type DisputeStep =
  | {
      ok: true
      next: ResultDisputeState
      /** The match event to append; null for a replay (nothing changed). */
      event: MatchEventCode | null
    }
  | { ok: false; code: MatchProblemCode }

const sameClaim = (a: Omit<DisputeClaim, 'at'> | null, b: Omit<DisputeClaim, 'at'>) =>
  a !== null &&
  a.outcome === b.outcome &&
  a.hostScore === b.hostScore &&
  a.guestScore === b.guestScore

export function sameVerdict(a: DisputeVerdict, b: DisputeVerdict): boolean {
  if (a.verdict !== b.verdict) return false
  if (a.verdict === 'void' || b.verdict === 'void') return true
  return a.outcome === b.outcome && a.hostScore === b.hostScore && a.guestScore === b.guestScore
}

/** Scores belong to a played result only, both or neither; a no-show has none. */
export function isValidVerdict(v: DisputeVerdict): boolean {
  if (v.verdict === 'void') return true
  const scored = v.hostScore !== null
  if (scored !== (v.guestScore !== null)) return false
  if (v.outcome !== 'played' && scored) return false
  const ok = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0 && n <= 99)
  return ok(v.hostScore) && ok(v.guestScore)
}

/** The dispute that a counter-report opens: the earlier proposal and the new report. */
export function openDispute(
  first: { side: MatchSide; claim: DisputeClaim },
  second: { side: MatchSide; claim: DisputeClaim },
  now: Date,
): ResultDisputeState {
  if (first.side === second.side) throw new RangeError('A dispute needs both sides')
  const claims = { host: null, guest: null } as ResultDisputeState['claims']
  claims[first.side] = first.claim
  claims[second.side] = second.claim
  return {
    status: 'open',
    openedAt: now,
    claims,
    decision: null,
    appealClosesAt: null,
    appeal: null,
    settledAt: null,
    finalizedAt: null,
    version: 1,
  }
}

/** Whether a decided dispute is due to become final at `now`. */
export function finalizationDue(s: ResultDisputeState, now: Date): boolean {
  if (s.status !== 'decided' || !s.decision) return false
  if (s.decision.round === 2) return true
  return s.appealClosesAt !== null && now.getTime() >= s.appealClosesAt.getTime()
}

/** Whether `side` may appeal now. */
export function canAppeal(s: ResultDisputeState, now: Date): boolean {
  return (
    s.status === 'decided' &&
    s.decision?.round === 1 &&
    s.appealClosesAt !== null &&
    now.getTime() < s.appealClosesAt.getTime()
  )
}

const step = (next: ResultDisputeState, event: MatchEventCode | null): DisputeStep => ({
  ok: true,
  next: event ? { ...next, version: next.version + 1 } : next,
  event,
})
const refuse = (code: MatchProblemCode): DisputeStep => ({ ok: false, code })

/** What a closed dispute answers a club's result report or confirmation. */
const reviewRefusal = (s: ResultDisputeState): MatchProblemCode =>
  s.status === 'decided' || s.status === 'appealed' ? 'result_under_review' : 'dispute_not_open'

export function decideDispute(
  s: ResultDisputeState,
  cmd: DisputeCommand,
  now: Date,
  cfg: ResultDisputeConfig = DEFAULT_RESULT_DISPUTE_CONFIG,
): DisputeStep {
  switch (cmd.type) {
    case 'claim': {
      if (s.status !== 'open') return refuse(reviewRefusal(s))
      if (sameClaim(s.claims[cmd.side], cmd.claim)) return step(s, null)
      return step(
        { ...s, claims: { ...s.claims, [cmd.side]: { ...cmd.claim, at: now } } },
        'result_dispute_claim_updated',
      )
    }

    case 'settle':
      if (s.status !== 'open') return refuse(reviewRefusal(s))
      return step({ ...s, status: 'settled', settledAt: now }, 'result_dispute_settled')

    case 'decide': {
      if (!isValidVerdict(cmd.verdict)) return refuse('decision_reason_not_allowed')
      if (!isDecisionReasonAllowed(cmd.verdict.verdict, cmd.reason)) {
        return refuse('decision_reason_not_allowed')
      }
      const current = s.decision
      const replay = (round: 1 | 2) =>
        current !== null &&
        current.round === round &&
        current.reason === cmd.reason &&
        sameVerdict(current, cmd.verdict)
      switch (s.status) {
        case 'open': {
          const decision: DisputeDecision = {
            ...cmd.verdict,
            round: 1,
            reason: cmd.reason,
            decidedAt: now,
          }
          const appealClosesAt = new Date(now.getTime() + cfg.appealWindowHours * HOUR_MS)
          return step(
            { ...s, status: 'decided', decision, appealClosesAt },
            'result_dispute_decided',
          )
        }
        case 'appealed': {
          // The decision after an appeal is final: no second appeal window.
          const decision: DisputeDecision = {
            ...cmd.verdict,
            round: 2,
            reason: cmd.reason,
            decidedAt: now,
          }
          return step(
            { ...s, status: 'decided', decision, appealClosesAt: null },
            'result_dispute_decided',
          )
        }
        case 'decided':
          return replay(current?.round ?? 1) ? step(s, null) : refuse('dispute_already_decided')
        case 'final':
          return replay(current?.round ?? 1) ? step(s, null) : refuse('dispute_not_open')
        case 'settled':
          return refuse('dispute_not_open')
      }
      break
    }

    case 'appeal':
      if (s.status === 'appealed') {
        return s.appeal?.side === cmd.side ? step(s, null) : refuse('appeal_not_allowed')
      }
      if (s.status === 'decided' && s.decision?.round === 1) {
        if (!canAppeal(s, now)) return refuse('appeal_window_closed')
        return step(
          { ...s, status: 'appealed', appeal: { side: cmd.side, reason: cmd.reason, at: now } },
          'result_dispute_appealed',
        )
      }
      if (s.status === 'final' && s.decision?.round === 1 && s.appeal === null) {
        return refuse('appeal_window_closed')
      }
      return refuse('appeal_not_allowed')

    case 'finalize':
      if (!finalizationDue(s, now)) return step(s, null)
      return step(
        { ...s, status: 'final', appealClosesAt: null, finalizedAt: now },
        'result_dispute_finalized',
      )
  }
  return refuse('invalid_transition')
}

// ---------------------------------------------------------------------------
// Event params and the fold (the projection is rebuildable from match_events)

export type DisputeEventParams = Record<string, string | number | boolean | null>

const claimParams = (prefix: MatchSide, c: DisputeClaim | null): DisputeEventParams => ({
  [`${prefix}Outcome`]: c?.outcome ?? null,
  [`${prefix}HostScore`]: c?.hostScore ?? null,
  [`${prefix}GuestScore`]: c?.guestScore ?? null,
  [`${prefix}At`]: c?.at.toISOString() ?? null,
})

/** The params stored with the event a step emitted (everything the fold needs). */
export function disputeEventParams(
  event: MatchEventCode,
  next: ResultDisputeState,
  cmd: DisputeCommand | null,
): DisputeEventParams {
  switch (event) {
    case 'result_dispute_opened':
      return {
        ...claimParams('host', next.claims.host),
        ...claimParams('guest', next.claims.guest),
      }
    case 'result_dispute_claim_updated': {
      const side = (cmd as Extract<DisputeCommand, { type: 'claim' }>).side
      const c = next.claims[side]!
      return { side, outcome: c.outcome, hostScore: c.hostScore, guestScore: c.guestScore }
    }
    case 'result_dispute_settled':
      return { side: (cmd as Extract<DisputeCommand, { type: 'settle' }>).side }
    case 'result_dispute_decided': {
      const d = next.decision!
      return {
        round: d.round,
        verdict: d.verdict,
        outcome: d.verdict === 'result' ? d.outcome : null,
        hostScore: d.verdict === 'result' ? d.hostScore : null,
        guestScore: d.verdict === 'result' ? d.guestScore : null,
        reason: d.reason,
        appealClosesAt: next.appealClosesAt?.toISOString() ?? null,
      }
    }
    case 'result_dispute_appealed':
      return { side: next.appeal!.side, reason: next.appeal!.reason }
    case 'result_dispute_finalized': {
      const d = next.decision!
      return { verdict: d.verdict, outcome: d.verdict === 'result' ? d.outcome : null }
    }
    default:
      return {}
  }
}

export type DisputeLogEntry = { code: MatchEventCode; at: Date; params: DisputeEventParams }

const num = (v: unknown) => (typeof v === 'number' ? v : null)
const str = (v: unknown) => (typeof v === 'string' ? v : null)

function claimFrom(p: DisputeEventParams, prefix: MatchSide): DisputeClaim | null {
  const outcome = str(p[`${prefix}Outcome`]) as MatchOutcome | null
  const at = str(p[`${prefix}At`])
  if (!outcome || !at) return null
  return {
    outcome,
    hostScore: num(p[`${prefix}HostScore`]),
    guestScore: num(p[`${prefix}GuestScore`]),
    at: new Date(at),
  }
}

/**
 * Rebuilds a dispute from its events, oldest first (match events with other codes are
 * ignored). Null when the log has no `result_dispute_opened`.
 */
export function foldResultDispute(log: readonly DisputeLogEntry[]): ResultDisputeState | null {
  let s: ResultDisputeState | null = null
  for (const e of log) {
    const p = e.params
    if (e.code === 'result_dispute_opened') {
      s = {
        status: 'open',
        openedAt: e.at,
        claims: { host: claimFrom(p, 'host'), guest: claimFrom(p, 'guest') },
        decision: null,
        appealClosesAt: null,
        appeal: null,
        settledAt: null,
        finalizedAt: null,
        version: 1,
      }
      continue
    }
    if (!s || !e.code.startsWith('result_dispute_')) continue
    const bump = { version: s.version + 1 }
    switch (e.code) {
      case 'result_dispute_claim_updated': {
        const side = p.side as MatchSide
        s = {
          ...s,
          ...bump,
          claims: {
            ...s.claims,
            [side]: {
              outcome: p.outcome as MatchOutcome,
              hostScore: num(p.hostScore),
              guestScore: num(p.guestScore),
              at: e.at,
            },
          },
        }
        break
      }
      case 'result_dispute_settled':
        s = { ...s, ...bump, status: 'settled', settledAt: e.at }
        break
      case 'result_dispute_decided': {
        const verdict = p.verdict as ResultDisputeVerdict
        const base = {
          round: (p.round === 2 ? 2 : 1) as 1 | 2,
          reason: p.reason as ResultDecisionReason,
          decidedAt: e.at,
        }
        const decision: DisputeDecision =
          verdict === 'void'
            ? { verdict: 'void', ...base }
            : {
                verdict: 'result',
                outcome: p.outcome as MatchOutcome,
                hostScore: num(p.hostScore),
                guestScore: num(p.guestScore),
                ...base,
              }
        const closes = str(p.appealClosesAt)
        s = {
          ...s,
          ...bump,
          status: 'decided',
          decision,
          appealClosesAt: closes ? new Date(closes) : null,
        }
        break
      }
      case 'result_dispute_appealed':
        s = {
          ...s,
          ...bump,
          status: 'appealed',
          appeal: { side: p.side as MatchSide, reason: p.reason as ResultAppealReason, at: e.at },
        }
        break
      case 'result_dispute_finalized':
        s = { ...s, ...bump, status: 'final', appealClosesAt: null, finalizedAt: e.at }
        break
    }
  }
  return s
}
