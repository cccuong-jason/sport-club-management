import type {
  DisputeReason,
  DisputeResolution,
  MatchEventCode,
  MatchProblemCode,
  MatchSide,
  ObligationKind,
  ObligationResolver,
  ObligationRole,
  ObligationStatus,
  SettlementReason,
  WaiverReason,
  WaiverStatus,
} from '@scm/contract'
import { HOUR_MS, MATCH_RULES } from './rules'
import type { TerminalStatus } from './state-machine'

/*
 * Settlement of the match hold deposit under Civil Code 2015 Art. 328
 * (ADR 0026). Pure functions only.
 *
 * The guest pays the deposit D to the host when it accepts. At the end:
 *
 *   fault (after waiver) | deposit  | obligation host -> guest | net host / guest
 *   ---------------------+----------+--------------------------+-----------------
 *   none                 | refund   | refund D                 |   0 / 0
 *   guest                | forfeit  | none                     |  +D / -D
 *   host                 | refund   | double_refund 2D         |  -D / +D
 *
 * Fault comes only from attendance (no-show) and cancellation (late cancel of
 * a confirmed match). The score is not an input: nothing here can pay money
 * according to who wins (Penal Code Art. 321, ADR 0026).
 */

export type Fault = MatchSide | null

/** Who failed to perform: the absent side, or the side that cancelled a confirmed match late. */
export function faultOf(terminal: TerminalStatus, lateCancel: boolean): Fault {
  switch (terminal) {
    case 'no_show_host':
      return 'host'
    case 'no_show_guest':
      return 'guest'
    case 'cancelled_by_host':
      return lateCancel ? 'host' : null
    case 'cancelled_by_guest':
      return lateCancel ? 'guest' : null
    case 'played':
    case 'expired':
    case 'voided':
      return null
  }
}

function reasonFor(terminal: TerminalStatus, fault: Fault): SettlementReason {
  switch (terminal) {
    case 'played':
      return 'match_played'
    case 'expired':
      return 'expired'
    case 'voided':
      return 'result_voided'
    case 'no_show_host':
      return 'host_no_show'
    case 'no_show_guest':
      return 'guest_no_show'
    case 'cancelled_by_host':
      return fault ? 'host_late_cancel' : 'cancelled_in_time'
    case 'cancelled_by_guest':
      return fault ? 'guest_late_cancel' : 'cancelled_in_time'
  }
}

export type SettlementInput = {
  terminal: TerminalStatus
  lateCancel: boolean
  /** The match hold deposit (integer VND, >= 0). */
  depositAmount: number
  /** Whether the guest's deposit reached the host. */
  depositPaid: boolean
  /** Both sides agreed to waive the penalty (or a no-fault cancel was confirmed). */
  penaltyWaived: boolean
}

/** none: no deposit on this match. unpaid: it was never paid (waived). */
export type DepositSettlement = 'none' | 'unpaid' | 'refund' | 'forfeit'

export type PlannedObligation = {
  debtor: MatchSide
  creditor: MatchSide
  kind: ObligationKind
  amount: number
  reason: SettlementReason
}

export type SettlementPlan = {
  /** Fault by attendance or cancellation, before any waiver. */
  fault: Fault
  /** True when a fault existed and the penalty was waived. */
  waived: boolean
  reason: SettlementReason
  deposit: DepositSettlement
  obligations: PlannedObligation[]
  /** Net money each club ends up with because of this match (VND); sums to 0. */
  net: { host: number; guest: number }
}

export function assertWholeVnd(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Amounts are non-negative safe integers of VND')
  }
}

/** Every transfer of the match: the deposit (if paid) and each obligation (if paid). */
export function netOf(
  depositPaid: number,
  obligations: ReadonlyArray<Pick<PlannedObligation, 'debtor' | 'creditor' | 'amount'>>,
): { host: number; guest: number } {
  const net = { host: depositPaid, guest: 0 - depositPaid }
  for (const o of obligations) {
    net[o.debtor] -= o.amount
    net[o.creditor] += o.amount
  }
  return net
}

/** What each club owes the other once a match reached a terminal state. */
export function planSettlement(i: SettlementInput): SettlementPlan {
  assertWholeVnd(i.depositAmount)
  const fault = faultOf(i.terminal, i.lateCancel)
  const waived = fault !== null && i.penaltyWaived
  const effective: Fault = waived ? null : fault
  const reason = waived ? 'penalty_waived' : reasonFor(i.terminal, fault)
  const d = i.depositAmount
  if (d === 0) {
    return { fault, waived, reason, deposit: 'none', obligations: [], net: { host: 0, guest: 0 } }
  }
  if (!i.depositPaid) {
    return { fault, waived, reason, deposit: 'unpaid', obligations: [], net: { host: 0, guest: 0 } }
  }
  const obligations: PlannedObligation[] =
    effective === 'guest'
      ? []
      : [
          {
            debtor: 'host',
            creditor: 'guest',
            kind: effective === 'host' ? 'double_refund' : 'refund',
            amount: effective === 'host' ? 2 * d : d,
            reason,
          },
        ]
  if (!obligations.every((o) => Number.isSafeInteger(o.amount))) {
    throw new RangeError('Obligation amount exceeds the safe integer range')
  }
  return {
    fault,
    waived,
    reason,
    deposit: effective === 'guest' ? 'forfeit' : 'refund',
    obligations,
    net: netOf(d, obligations),
  }
}

/** Due time of an obligation created at `at`. */
export function obligationDueAt(at: Date): Date {
  return new Date(at.getTime() + MATCH_RULES.obligationDueHours * HOUR_MS)
}

// ---------------------------------------------------------------------------
// Obligation lifecycle

export type ObligationDispute = { reason: DisputeReason; openedBy: ObligationRole; openedAt: Date }

/** Current state of one obligation (the projection of its events). */
export type ObligationState = {
  status: ObligationStatus
  amount: number
  dueAt: Date
  markedPaidAt: Date | null
  bankReference: string | null
  confirmedAt: Date | null
  settledLate: boolean
  overdueAt: Date | null
  dispute: ObligationDispute | null
  resolution: DisputeResolution | null
  resolvedBy: ObligationResolver | null
  resolvedAt: Date | null
  version: number
}

export function newObligation(amount: number, dueAt: Date): ObligationState {
  assertWholeVnd(amount)
  if (amount === 0) throw new RangeError('An obligation moves a positive amount')
  return {
    status: 'pending',
    amount,
    dueAt,
    markedPaidAt: null,
    bankReference: null,
    confirmedAt: null,
    settledLate: false,
    overdueAt: null,
    dispute: null,
    resolution: null,
    resolvedBy: null,
    resolvedAt: null,
    version: 1,
  }
}

export type ObligationActor = ObligationRole | 'operator' | 'system'

export type ObligationCommand =
  | { type: 'mark_paid'; bankReference: string | null }
  | { type: 'confirm_receipt' }
  | { type: 'open_dispute'; reason: DisputeReason }
  | { type: 'resolve_dispute'; outcome: DisputeResolution }
  | { type: 'write_off' }
  | { type: 'mark_overdue' }

export type ObligationEventCode = Extract<
  MatchEventCode,
  | 'settlement_obligation_marked_paid'
  | 'settlement_receipt_confirmed'
  | 'settlement_dispute_opened'
  | 'settlement_dispute_resolved'
  | 'settlement_obligation_written_off'
  | 'settlement_obligation_overdue'
>

/** event null: the command was already in effect (a replay); nothing changes. */
export type ObligationDecision =
  | { ok: true; next: ObligationState; event: ObligationEventCode | null }
  | { ok: false; code: MatchProblemCode }

const refuse = (code: MatchProblemCode): ObligationDecision => ({ ok: false, code })
const same = (s: ObligationState): ObligationDecision => ({ ok: true, next: s, event: null })
const step = (
  s: ObligationState,
  patch: Partial<ObligationState>,
  event: ObligationEventCode,
): ObligationDecision => ({ ok: true, next: { ...s, ...patch, version: s.version + 1 }, event })

/** Paid after the due time? The debtor's own report counts as the payment time. */
const lateWhen = (s: ObligationState, now: Date) =>
  (s.markedPaidAt ?? now).getTime() > s.dueAt.getTime()

/** Who may end a dispute with which outcome: each side may only concede. */
export function mayResolve(actor: ObligationActor, outcome: DisputeResolution): boolean {
  switch (actor) {
    case 'operator':
      return true
    case 'debtor':
      return outcome === 'unpaid'
    case 'creditor':
      return outcome === 'paid' || outcome === 'written_off'
    case 'system':
      return false
  }
}

/** Which side may raise a dispute reason. */
export function mayDispute(
  actor: ObligationActor,
  reason: DisputeReason,
  s: ObligationState,
): boolean {
  if (actor !== 'debtor' && actor !== 'creditor') return false
  switch (reason) {
    case 'not_received':
      return actor === 'creditor' && s.markedPaidAt !== null
    case 'already_paid':
      return actor === 'debtor'
    case 'amount_incorrect':
    case 'outcome_contested':
    case 'other':
      return true
  }
}

/**
 * The obligation state machine. Every command is idempotent: repeating one
 * that is already in effect returns the same state with no event.
 */
export function decideObligation(
  s: ObligationState,
  actor: ObligationActor,
  cmd: ObligationCommand,
  now: Date,
): ObligationDecision {
  switch (cmd.type) {
    case 'mark_paid': {
      if (actor !== 'debtor') return refuse('not_obligation_debtor')
      if (s.status !== 'pending') return refuse('obligation_not_pending')
      if (s.markedPaidAt && s.bankReference === cmd.bankReference) return same(s)
      return step(
        s,
        { markedPaidAt: s.markedPaidAt ?? now, bankReference: cmd.bankReference },
        'settlement_obligation_marked_paid',
      )
    }

    case 'confirm_receipt':
      if (actor !== 'creditor') return refuse('not_obligation_creditor')
      if (s.status === 'paid_confirmed') return same(s)
      if (s.status !== 'pending') return refuse('obligation_not_pending')
      return step(
        s,
        { status: 'paid_confirmed', confirmedAt: now, settledLate: lateWhen(s, now) },
        'settlement_receipt_confirmed',
      )

    case 'open_dispute':
      if (actor !== 'debtor' && actor !== 'creditor') return refuse('invalid_transition')
      if (
        s.status === 'disputed' &&
        s.dispute?.openedBy === actor &&
        s.dispute.reason === cmd.reason
      ) {
        return same(s)
      }
      if (s.status !== 'pending') return refuse('obligation_not_pending')
      if (!mayDispute(actor, cmd.reason, s)) return refuse('dispute_reason_not_allowed')
      return step(
        s,
        {
          status: 'disputed',
          dispute: { reason: cmd.reason, openedBy: actor, openedAt: now },
          resolution: null,
          resolvedBy: null,
          resolvedAt: null,
        },
        'settlement_dispute_opened',
      )

    case 'resolve_dispute': {
      if (s.status !== 'disputed') {
        // A replay of the resolution that already ended the dispute.
        if (s.resolution === cmd.outcome && s.resolvedBy === actor) return same(s)
        return refuse('obligation_not_disputed')
      }
      if (!mayResolve(actor, cmd.outcome)) return refuse('resolution_not_allowed')
      const ended = {
        dispute: null,
        resolution: cmd.outcome,
        resolvedBy: actor,
        resolvedAt: now,
      }
      switch (cmd.outcome) {
        case 'paid':
          return step(
            s,
            { ...ended, status: 'paid_confirmed', confirmedAt: now, settledLate: lateWhen(s, now) },
            'settlement_dispute_resolved',
          )
        case 'unpaid':
          return step(
            s,
            { ...ended, status: 'pending', markedPaidAt: null, bankReference: null },
            'settlement_dispute_resolved',
          )
        default: // 'written_off'
          return step(s, { ...ended, status: 'written_off' }, 'settlement_dispute_resolved')
      }
    }

    case 'write_off':
      if (actor !== 'creditor' && actor !== 'operator' && actor !== 'system') {
        return refuse('not_obligation_creditor')
      }
      if (s.status === 'written_off') return same(s)
      if (s.status !== 'pending') return refuse('obligation_not_pending')
      return step(
        s,
        { status: 'written_off', resolvedBy: actor, resolvedAt: now, resolution: null },
        'settlement_obligation_written_off',
      )

    case 'mark_overdue':
      if (actor !== 'system') return refuse('invalid_transition')
      if (!overdueDue(s, now)) return same(s)
      return step(s, { overdueAt: now }, 'settlement_obligation_overdue')
  }
}

/** The sweeper should record this obligation as overdue now. */
export function overdueDue(s: ObligationState, now: Date): boolean {
  return (
    s.status === 'pending' &&
    s.overdueAt === null &&
    s.markedPaidAt === null &&
    now.getTime() >= s.dueAt.getTime()
  )
}

/** Unpaid past due, live (for display; reputation uses the recorded `overdueAt`). */
export function isPastDue(s: ObligationState, now: Date): boolean {
  return s.status === 'pending' && s.markedPaidAt === null && now.getTime() >= s.dueAt.getTime()
}

/**
 * Counts against the debtor's reputation: recorded overdue, still pending and
 * not reported paid. A dispute freezes it (status disputed is not counted).
 */
export function isFlagged(s: ObligationState): boolean {
  return s.status === 'pending' && s.overdueAt !== null && s.markedPaidAt === null
}

export type SettlementReputationDelta = { overdue: -1 | 0 | 1; settled: 0 | 1; settledLate: 0 | 1 }

/** Change to the debtor's settlement record caused by one transition. */
export function settlementReputationDelta(
  before: ObligationState | null,
  after: ObligationState,
): SettlementReputationDelta {
  const flagged = (s: ObligationState | null) => (s && isFlagged(s) ? 1 : 0)
  const becamePaid = after.status === 'paid_confirmed' && before?.status !== 'paid_confirmed'
  return {
    overdue: (flagged(after) - flagged(before)) as -1 | 0 | 1,
    settled: becamePaid ? 1 : 0,
    settledLate: becamePaid && after.settledLate ? 1 : 0,
  }
}

/** One recorded transition of an obligation, enough to rebuild its state. */
export type ObligationLogEntry = {
  actor: ObligationActor
  command: ObligationCommand
  at: Date
}

/**
 * Rebuilds an obligation from its creation facts and its log. The projection
 * table must always equal this (tested); it can be rebuilt from the log.
 */
export function foldObligation(
  created: { amount: number; dueAt: Date },
  log: ReadonlyArray<ObligationLogEntry>,
): ObligationState {
  let s = newObligation(created.amount, created.dueAt)
  for (const e of log) {
    const d = decideObligation(s, e.actor, e.command, e.at)
    if (!d.ok) throw new Error(`Log entry refused: ${d.code}`)
    s = d.next
  }
  return s
}

// ---------------------------------------------------------------------------
// Penalty waiver (both sides agree)

export type WaiverState = {
  status: WaiverStatus
  proposedBy: MatchSide
  reason: WaiverReason
  proposedAt: Date
  answeredAt: Date | null
}

export type WaiverDecision =
  { ok: true; next: WaiverState; changed: boolean } | { ok: false; code: MatchProblemCode }

/**
 * A side proposes waiving the penalty of an ended match. Only possible while a
 * penalty is in effect (a fault, not yet waived) and, when the host is at fault,
 * while its double refund is still pending.
 */
export function decideWaiverProposal(
  ctx: {
    fault: Fault
    waived: boolean
    /** A deposit was paid, so the penalty moves money. */
    depositPaid: boolean
    /** Status of the host's double refund: null when there is none (guest at fault). */
    penaltyObligationPending: boolean | null
  },
  current: WaiverState | null,
  side: MatchSide,
  reason: WaiverReason,
  now: Date,
): WaiverDecision {
  if (ctx.fault === null || ctx.waived || !ctx.depositPaid) {
    return { ok: false, code: 'no_penalty_to_waive' }
  }
  if (ctx.penaltyObligationPending === false) return { ok: false, code: 'obligation_not_pending' }
  if (current?.status === 'proposed') {
    if (current.proposedBy === side && current.reason === reason) {
      return { ok: true, next: current, changed: false }
    }
    return { ok: false, code: 'waiver_already_proposed' }
  }
  return {
    ok: true,
    next: { status: 'proposed', proposedBy: side, reason, proposedAt: now, answeredAt: null },
    changed: true,
  }
}

/** The other side answers an open proposal. */
export function decideWaiverAnswer(
  current: WaiverState | null,
  side: MatchSide,
  accept: boolean,
  now: Date,
): WaiverDecision {
  if (!current) return { ok: false, code: 'no_waiver_to_answer' }
  const answered: WaiverStatus = accept ? 'accepted' : 'declined'
  if (current.status !== 'proposed') {
    if (current.status === answered && current.proposedBy !== side) {
      return { ok: true, next: current, changed: false }
    }
    return { ok: false, code: 'no_waiver_to_answer' }
  }
  if (current.proposedBy === side) return { ok: false, code: 'cannot_answer_own_waiver' }
  return { ok: true, next: { ...current, status: answered, answeredAt: now }, changed: true }
}

/** A cancel for weather or a closed venue proposes a no-fault settlement. */
export function waiverReasonForCancel(
  reason: 'team_decision' | 'weather' | 'venue_closed',
): WaiverReason | null {
  return reason === 'team_decision' ? null : reason
}
