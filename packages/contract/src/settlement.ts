import { z } from 'zod'
import { Id, PositiveMoneyVnd } from './common'
import { BankAccount, MatchSide } from './match-parties'

/*
 * Settlement of a match hold deposit (ADR 0026, Civil Code 2015 Art. 328).
 *
 * The guest pays the match hold deposit straight to the host. When the match
 * ends, the rules below decide what, if anything, one club owes the other.
 * The platform never holds, receives or moves money, and nothing here depends
 * on the score: only on attendance and cancellation.
 *
 * - Guest no-show or late cancel: the host keeps the deposit (no obligation).
 * - Host no-show or late cancel: the host owes the deposit back plus an equal
 *   amount (`double_refund`).
 * - Played, cancelled in time, or a waived penalty: the host owes the deposit
 *   back (`refund`).
 *
 * Obligations are paid between the clubs' own accounts, so the creditor
 * confirms receipt by hand.
 */

/** refund: the deposit back. double_refund: the deposit back plus an equal amount (Art. 328(2)). */
export const ObligationKind = z.enum(['refund', 'double_refund'])
export type ObligationKind = z.infer<typeof ObligationKind>

export const ObligationStatus = z.enum(['pending', 'paid_confirmed', 'disputed', 'written_off'])
export type ObligationStatus = z.infer<typeof ObligationStatus>

/** Why a settlement came out the way it did. Attendance and cancellation only, never the score. */
export const SettlementReason = z.enum([
  'match_played',
  'cancelled_in_time',
  'expired',
  'host_no_show',
  'host_late_cancel',
  'guest_no_show',
  'guest_late_cancel',
  'penalty_waived',
  /** An operator voided the disputed result (ADR 0041): nobody is at fault. */
  'result_voided',
])
export type SettlementReason = z.infer<typeof SettlementReason>

/** The side of an obligation a club is on. */
export const ObligationRole = z.enum(['debtor', 'creditor'])
export type ObligationRole = z.infer<typeof ObligationRole>

/**
 * not_received: the creditor says a transfer the debtor reported never arrived (creditor only).
 * already_paid: the debtor paid and the creditor has not confirmed (debtor only).
 * amount_incorrect, outcome_contested (the attendance outcome is wrong), other: either side.
 */
export const DisputeReason = z.enum([
  'not_received',
  'already_paid',
  'amount_incorrect',
  'outcome_contested',
  'other',
])
export type DisputeReason = z.infer<typeof DisputeReason>

/**
 * How a dispute ends. A side may only concede: the debtor may accept it is unpaid,
 * the creditor may confirm it was paid or write it off. An operator may decide any.
 */
export const DisputeResolution = z.enum(['paid', 'unpaid', 'written_off'])
export type DisputeResolution = z.infer<typeof DisputeResolution>

/** Who resolved a dispute or wrote an obligation off. */
export const ObligationResolver = z.enum(['debtor', 'creditor', 'operator', 'system'])
export type ObligationResolver = z.infer<typeof ObligationResolver>

/** Why a cancelling side cancels. weather and venue_closed propose a no-fault settlement. */
export const CancelReason = z.enum(['team_decision', 'weather', 'venue_closed'])
export type CancelReason = z.infer<typeof CancelReason>

/** Grounds for waiving a penalty; both sides must agree. */
export const WaiverReason = z.enum(['mutual_agreement', 'weather', 'venue_closed'])
export type WaiverReason = z.infer<typeof WaiverReason>

export const WaiverStatus = z.enum(['proposed', 'accepted', 'declined'])
export type WaiverStatus = z.infer<typeof WaiverStatus>

/**
 * Domain events of a match and its settlement, appended to the match's event
 * log. The deadline sweeper emits the first four kinds of change.
 */
export const MatchEventCode = z.enum([
  'match_acceptance_closed',
  'match_deposit_expired',
  'match_result_auto_confirmed',
  'settlement_obligation_overdue',
  'settlement_obligation_created',
  'settlement_obligation_marked_paid',
  'settlement_receipt_confirmed',
  'settlement_dispute_opened',
  'settlement_dispute_resolved',
  'settlement_obligation_written_off',
  'settlement_waiver_proposed',
  'settlement_waiver_accepted',
  'settlement_waiver_declined',
  // Result disputes (ADR 0041)
  'result_dispute_opened',
  'result_dispute_claim_updated',
  'result_dispute_settled',
  'result_dispute_decided',
  'result_dispute_appealed',
  'result_dispute_finalized',
])
export type MatchEventCode = z.infer<typeof MatchEventCode>

export const MatchEventActor = z.enum(['host', 'guest', 'system', 'operator'])
export type MatchEventActor = z.infer<typeof MatchEventActor>

// ---------------------------------------------------------------------------
// Inputs

/** Optional body of the cancel route. */
export const CancelMatchInput = z
  .object({ reason: CancelReason.default('team_decision') })
  .default({ reason: 'team_decision' })
export type CancelMatchInput = z.input<typeof CancelMatchInput>

/** A bank transfer reference the debtor may quote (ASCII, as banks print it). */
export const BankReference = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9 ._/-]+$/, 'ASCII letters, digits, spaces and . _ / -')

export const MarkObligationPaidInput = z.object({ bankReference: BankReference.nullish() })
export type MarkObligationPaidInput = z.input<typeof MarkObligationPaidInput>

export const OpenDisputeInput = z.object({ reason: DisputeReason })
export type OpenDisputeInput = z.infer<typeof OpenDisputeInput>

export const ResolveDisputeInput = z.object({ outcome: DisputeResolution })
export type ResolveDisputeInput = z.infer<typeof ResolveDisputeInput>

export const ProposeWaiverInput = z.object({ reason: WaiverReason })
export type ProposeWaiverInput = z.infer<typeof ProposeWaiverInput>

export const AnswerWaiverInput = z.object({ accept: z.boolean() })
export type AnswerWaiverInput = z.infer<typeof AnswerWaiverInput>

export const ObligationListQuery = z.object({
  role: ObligationRole.optional(),
  status: ObligationStatus.optional(),
})
export type ObligationListQuery = z.infer<typeof ObligationListQuery>

// ---------------------------------------------------------------------------
// Outputs

const TimestampOut = z.iso.datetime({ offset: true })

export const SettlementObligationView = z.object({
  id: Id,
  matchId: Id,
  debtorClubId: Id,
  creditorClubId: Id,
  /** The viewer's side of this obligation. */
  viewerRole: ObligationRole,
  kind: ObligationKind,
  reason: SettlementReason,
  amount: PositiveMoneyVnd,
  /** Quote it in the transfer content so the creditor can recognise the transfer. */
  referenceCode: z.string(),
  dueAt: TimestampOut,
  status: ObligationStatus,
  /** Pending, unpaid and past its due time right now. */
  pastDue: z.boolean(),
  /** When the deadline sweeper recorded it as overdue (kept as history). */
  overdueSince: TimestampOut.nullable(),
  /** The debtor's report that it paid (the creditor still has to confirm). */
  markedPaidAt: TimestampOut.nullable(),
  bankReference: z.string().nullable(),
  confirmedAt: TimestampOut.nullable(),
  /** Confirmed, but paid after the due time. */
  settledLate: z.boolean(),
  dispute: z
    .object({ reason: DisputeReason, openedBy: ObligationRole, openedAt: TimestampOut })
    .nullable(),
  resolution: DisputeResolution.nullable(),
  resolvedBy: ObligationResolver.nullable(),
  resolvedAt: TimestampOut.nullable(),
  /** Increases with every change; equal versions mean the same state. */
  version: z.number().int().positive(),
  /** The creditor's receiving account; club admins only. */
  creditorAccount: BankAccount.nullable(),
  /** EMVCo VietQR payload for the debtor's admins while it is unpaid. */
  vietQr: z.string().nullable(),
})
export type SettlementObligationView = z.input<typeof SettlementObligationView>

export const SettlementObligationList = z.object({ items: z.array(SettlementObligationView) })

export const SettlementWaiverView = z.object({
  reason: WaiverReason,
  proposedBy: MatchSide,
  proposedAt: TimestampOut,
  status: WaiverStatus,
  answeredAt: TimestampOut.nullable(),
})
export type SettlementWaiverView = z.input<typeof SettlementWaiverView>

export const MatchEventView = z.object({
  id: Id,
  code: MatchEventCode,
  actor: MatchEventActor,
  obligationId: Id.nullable(),
  at: TimestampOut,
  /** Code-specific values (reason codes, amounts in VND); never sentences. */
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
})
export type MatchEventView = z.input<typeof MatchEventView>

export const MatchEventList = z.object({ items: z.array(MatchEventView) })
