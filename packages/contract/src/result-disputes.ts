import { z } from 'zod'
import { Id, MoneyVnd } from './common'
import { MatchSide } from './match-parties'
import { MatchOutcome, MatchStatus, Score } from './matches'
import { MatchEventView } from './settlement'

/*
 * Disputed match results (ADR 0041). When the two clubs report different results, an
 * operator decides: a result (outcome and, optionally, the score) or a void. The decision
 * is provisional for an appeal window; either club may appeal once, and the decision after
 * an appeal is final. Only a final decision closes the match, so its effects (deposit
 * settlement, reliability, level rating) apply exactly once. Every value is a code: the
 * clients render the words (ADR 0013).
 */

const TimestampOut = z.iso.datetime({ offset: true })

/**
 * open: waiting for an operator (the clubs may still agree, which settles it).
 * settled: the clubs agreed before a decision (terminal).
 * decided: an operator decided; the appeal window is open.
 * appealed: a club appealed; waiting for the operator's final decision.
 * final: the decision closed the match (terminal).
 */
export const ResultDisputeStatus = z.enum(['open', 'settled', 'decided', 'appealed', 'final'])
export type ResultDisputeStatus = z.infer<typeof ResultDisputeStatus>

/** result: this is what happened. void: no result can be established; nobody is at fault. */
export const ResultDisputeVerdict = z.enum(['result', 'void'])
export type ResultDisputeVerdict = z.infer<typeof ResultDisputeVerdict>

/** Why the operator decided as they did. Each verdict allows its own reasons. */
export const ResultDecisionReason = z.enum([
  /** Check-ins at the pitch support one claim (who was there). */
  'checkin_evidence',
  /** The match timeline (deposit, cancel attempts, messages of record) supports one claim. */
  'event_evidence',
  /** One club admitted the other's version to the operator. */
  'party_admission',
  /** Both clubs agree on the outcome; only the score differs (decided without a score). */
  'claims_agree_on_outcome',
  'insufficient_evidence',
  'conflicting_evidence',
  /** Abuse of the result flow (fabricated claims, threats): void, record kept. */
  'misconduct',
  'other',
])
export type ResultDecisionReason = z.infer<typeof ResultDecisionReason>

export const RESULT_DECISION_REASONS = {
  result: [
    'checkin_evidence',
    'event_evidence',
    'party_admission',
    'claims_agree_on_outcome',
    'other',
  ],
  void: ['insufficient_evidence', 'conflicting_evidence', 'misconduct', 'other'],
} as const satisfies Record<ResultDisputeVerdict, readonly ResultDecisionReason[]>

export function isDecisionReasonAllowed(
  verdict: ResultDisputeVerdict,
  reason: ResultDecisionReason,
): boolean {
  return (RESULT_DECISION_REASONS[verdict] as readonly string[]).includes(reason)
}

export const ResultAppealReason = z.enum([
  'new_evidence',
  'decision_error',
  'procedural_error',
  'other',
])
export type ResultAppealReason = z.infer<typeof ResultAppealReason>

/** Internal note of the operator. Never shown to the clubs. */
export const OperatorNote = z.string().trim().min(1).max(1000)

// ---------------------------------------------------------------------------
// Inputs

const scoresMatchOutcome = (v: {
  outcome: MatchOutcome
  hostScore?: number | null
  guestScore?: number | null
}) =>
  v.outcome === 'played'
    ? (v.hostScore == null) === (v.guestScore == null)
    : v.hostScore == null && v.guestScore == null

export const DecideResultDisputeInput = z
  .discriminatedUnion('verdict', [
    z.object({
      verdict: z.literal('result'),
      outcome: MatchOutcome,
      /** Both or neither for a played match (neither: played, score not established). */
      hostScore: Score.nullish(),
      guestScore: Score.nullish(),
      reason: ResultDecisionReason,
      note: OperatorNote.nullish(),
    }),
    z.object({
      verdict: z.literal('void'),
      reason: ResultDecisionReason,
      note: OperatorNote.nullish(),
    }),
  ])
  .superRefine((v, ctx) => {
    if (v.verdict === 'result' && !scoresMatchOutcome(v)) {
      ctx.addIssue({
        code: 'custom',
        path: ['hostScore'],
        message: 'A played match takes both scores or neither; a no-show takes none',
      })
    }
    if (!isDecisionReasonAllowed(v.verdict, v.reason)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `Reason ${v.reason} does not fit the verdict ${v.verdict}`,
      })
    }
  })
export type DecideResultDisputeInput = z.input<typeof DecideResultDisputeInput>

export const AppealResultDisputeInput = z.object({ reason: ResultAppealReason })
export type AppealResultDisputeInput = z.infer<typeof AppealResultDisputeInput>

export const ResultDisputeListQuery = z.object({
  /** Without a status: the operator's queue (open and appealed), oldest first. */
  status: ResultDisputeStatus.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type ResultDisputeListQuery = z.input<typeof ResultDisputeListQuery>

// ---------------------------------------------------------------------------
// Outputs

export const ResultClaimView = z.object({
  outcome: MatchOutcome,
  hostScore: z.number().int().nullable(),
  guestScore: z.number().int().nullable(),
  at: TimestampOut,
})
export type ResultClaimView = z.input<typeof ResultClaimView>

export const ResultDecisionView = z.object({
  /** 1: the first decision. 2: the decision after an appeal (final). */
  round: z.number().int().min(1).max(2),
  verdict: ResultDisputeVerdict,
  outcome: MatchOutcome.nullable(),
  hostScore: z.number().int().nullable(),
  guestScore: z.number().int().nullable(),
  reason: ResultDecisionReason,
  decidedAt: TimestampOut,
})
export type ResultDecisionView = z.input<typeof ResultDecisionView>

export const ResultAppealView = z.object({
  side: MatchSide,
  reason: ResultAppealReason,
  at: TimestampOut,
})

const DisputeCore = z.object({
  id: Id,
  matchId: Id,
  status: ResultDisputeStatus,
  openedAt: TimestampOut,
  /** Each club's latest claim. */
  claims: z.object({ host: ResultClaimView.nullable(), guest: ResultClaimView.nullable() }),
  /** The current decision (the latest round). */
  decision: ResultDecisionView.nullable(),
  /** While decided: the last moment to appeal. */
  appealClosesAt: TimestampOut.nullable(),
  appeal: ResultAppealView.nullable(),
  settledAt: TimestampOut.nullable(),
  finalizedAt: TimestampOut.nullable(),
  /** +1 per transition; a replayed command returns the same version. */
  version: z.number().int().min(1),
})

/** A dispute as one of the two clubs sees it (no operator ids or notes). */
export const ResultDisputeView = DisputeCore.extend({
  viewerSide: MatchSide,
  /** Whether the viewer's club may appeal now. */
  canAppeal: z.boolean(),
})
export type ResultDisputeView = z.input<typeof ResultDisputeView>

/** What one side's check-ins show (counts and times only: no players, no coordinates). */
export const SideCheckinEvidence = z.object({
  players: z.number().int().min(0),
  firstAt: TimestampOut.nullable(),
  lastAt: TimestampOut.nullable(),
  /** Median distance to the pitch of the check-ins that had one. */
  medianDistanceM: z.number().int().nullable(),
})
export type SideCheckinEvidence = z.input<typeof SideCheckinEvidence>

export const ResultDisputeOperatorView = DisputeCore.extend({
  match: z.object({
    status: MatchStatus,
    venueName: z.string(),
    startsAt: TimestampOut,
    endsAt: TimestampOut,
    depositAmount: MoneyVnd,
    hostClubId: Id,
    hostClubName: z.string(),
    guestClubId: Id,
    guestClubName: z.string(),
  }),
  evidence: z.object({ host: SideCheckinEvidence, guest: SideCheckinEvidence }),
  /** The match event log, oldest first. */
  events: z.array(MatchEventView),
  /** Every decision ever made, with the operator and the internal note. */
  decisions: z.array(
    ResultDecisionView.extend({ operatorId: z.string(), note: z.string().nullable() }),
  ),
})
export type ResultDisputeOperatorView = z.input<typeof ResultDisputeOperatorView>

export const ResultDisputeSummary = z.object({
  id: Id,
  matchId: Id,
  status: ResultDisputeStatus,
  hostClubId: Id,
  guestClubId: Id,
  openedAt: TimestampOut,
  decidedAt: TimestampOut.nullable(),
  appealedAt: TimestampOut.nullable(),
  appealClosesAt: TimestampOut.nullable(),
})
export type ResultDisputeSummary = z.input<typeof ResultDisputeSummary>

export const ResultDisputeList = z.object({ items: z.array(ResultDisputeSummary) })
