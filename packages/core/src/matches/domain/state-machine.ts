import type {
  DepositStatus,
  FeeSplitRule,
  MatchOutcome,
  MatchProblemCode,
  MatchSide,
  MatchStatus,
} from '@scm/contract'
import { HOUR_MS, MATCH_RULES, MINUTE_MS } from './rules'

/*
 * The match lifecycle as a pure function: given the facts of a match, who is
 * acting and what they ask for, decide the next status or refuse with a code.
 *
 *   draft ──open──> open ──accept──> pending_deposit ──deposits_paid──> confirmed
 *                    │                     │  (no deposit: accept ───────────^)
 *                    │                     │                                │
 *                    └─expire─> expired <──┘ (deposit due passed)           │
 *   draft/open/pending_deposit/confirmed ──cancel──> cancelled_by_{host,guest}
 *   confirmed ──finalize(outcome)──> played | no_show_host | no_show_guest
 */

export type MatchActor = 'host' | 'guest' | 'outsider' | 'system'

export type MatchCommand =
  | { type: 'open' }
  | { type: 'accept' }
  | { type: 'cancel' }
  | { type: 'deposits_paid' }
  | { type: 'expire' }
  | { type: 'finalize'; outcome: MatchOutcome }

export type MatchCommandType = MatchCommand['type']

/** What the rules need to know about a match. */
export type MatchFacts = {
  status: MatchStatus
  startsAt: Date
  endsAt: Date
  depositAmount: number
  hostDeposit: boolean
  lateCancelHours: number
  depositDueAt: Date | null
}

export type Decision =
  { ok: true; next: MatchStatus; lateCancel: boolean } | { ok: false; code: MatchProblemCode }

export const TERMINAL_STATUSES = [
  'played',
  'cancelled_by_host',
  'cancelled_by_guest',
  'no_show_host',
  'no_show_guest',
  'expired',
] as const satisfies ReadonlyArray<MatchStatus>
export type TerminalStatus = (typeof TERMINAL_STATUSES)[number]

export function isTerminal(status: MatchStatus): status is TerminalStatus {
  return (TERMINAL_STATUSES as ReadonlyArray<MatchStatus>).includes(status)
}

export function requiresDeposit(m: Pick<MatchFacts, 'depositAmount'>): boolean {
  return m.depositAmount > 0
}

/** Sides that owe a deposit once the match is accepted. */
export function depositPayers(m: Pick<MatchFacts, 'depositAmount' | 'hostDeposit'>): MatchSide[] {
  if (!requiresDeposit(m)) return []
  return m.hostDeposit ? ['guest', 'host'] : ['guest']
}

/** Last moment another club may accept: leaves time to pay the deposit before kick-off. */
export function acceptBy(m: Pick<MatchFacts, 'startsAt' | 'depositAmount'>): Date {
  const lead = requiresDeposit(m)
    ? MATCH_RULES.depositCutoffBeforeStartHours * HOUR_MS
    : MATCH_RULES.acceptCutoffBeforeStartMinutes * MINUTE_MS
  return new Date(m.startsAt.getTime() - lead)
}

/** Deposits are due a fixed window after acceptance, but never later than the cut-off before kick-off. */
export function depositDueAt(acceptedAt: Date, startsAt: Date): Date {
  return new Date(
    Math.min(
      acceptedAt.getTime() + MATCH_RULES.depositWindowHours * HOUR_MS,
      startsAt.getTime() - MATCH_RULES.depositCutoffBeforeStartHours * HOUR_MS,
    ),
  )
}

/** From this moment a cancellation of a confirmed match forfeits the canceller's deposit. */
export function lateCancelFrom(m: Pick<MatchFacts, 'startsAt' | 'lateCancelHours'>): Date {
  return new Date(m.startsAt.getTime() - m.lateCancelHours * HOUR_MS)
}

const ok = (next: MatchStatus, lateCancel = false): Decision => ({ ok: true, next, lateCancel })
const no = (code: MatchProblemCode): Decision => ({ ok: false, code })

export function decide(m: MatchFacts, actor: MatchActor, cmd: MatchCommand, now: Date): Decision {
  const started = now.getTime() >= m.startsAt.getTime()
  switch (cmd.type) {
    case 'open':
      if (actor !== 'host') return no('not_host')
      if (m.status !== 'draft') return no('match_not_draft')
      if (now >= acceptBy(m)) return no('accept_window_closed')
      return ok('open')

    case 'accept':
      if (actor === 'host') return no('own_match')
      if (actor !== 'outsider')
        return no(actor === 'guest' ? 'match_not_open' : 'invalid_transition')
      if (m.status !== 'open') return no('match_not_open')
      if (now >= acceptBy(m)) {
        return no(requiresDeposit(m) ? 'deposit_deadline_passed' : 'accept_window_closed')
      }
      return ok(requiresDeposit(m) ? 'pending_deposit' : 'confirmed')

    case 'cancel':
      if (actor === 'outsider') return no('not_a_participant')
      if (actor === 'system') return no('invalid_transition')
      if (isTerminal(m.status)) return no('invalid_transition')
      if ((m.status === 'draft' || m.status === 'open') && actor !== 'host') return no('not_host')
      if (started) return no('match_already_started')
      return ok(
        actor === 'host' ? 'cancelled_by_host' : 'cancelled_by_guest',
        m.status === 'confirmed' && now >= lateCancelFrom(m),
      )

    case 'deposits_paid':
      if (actor !== 'system' || m.status !== 'pending_deposit') return no('invalid_transition')
      return ok('confirmed')

    case 'expire':
      if (actor !== 'system') return no('invalid_transition')
      if ((m.status === 'draft' || m.status === 'open') && now >= acceptBy(m)) return ok('expired')
      if (m.status === 'pending_deposit' && m.depositDueAt && now >= m.depositDueAt) {
        return ok('expired')
      }
      return no('invalid_transition')

    case 'finalize':
      if (actor === 'outsider') return no('not_a_participant')
      if (m.status !== 'confirmed') return no('match_not_confirmed')
      if (!started) return no('match_not_started')
      return ok(cmd.outcome)
  }
}

/** The timeout that applies now, if any (lazy expiry on every read and write). */
export function dueTimeout(m: MatchFacts, now: Date): MatchCommand | null {
  return decide(m, 'system', { type: 'expire' }, now).ok ? { type: 'expire' } : null
}

// ---------------------------------------------------------------------------
// Deposits at the end of a match

/** refund: the payee returns it. forfeit: the payee (the other side) keeps it. */
export type DepositOutcome = 'refund' | 'forfeit'

/**
 * Who loses their deposit: the side that did not show up, or the side that
 * cancelled a confirmed match inside the late-cancel window. Everyone else is
 * refunded. Deposits never go to the platform.
 */
export function depositOutcome(
  terminal: TerminalStatus,
  payer: MatchSide,
  lateCancel: boolean,
): DepositOutcome {
  switch (terminal) {
    case 'no_show_host':
      return payer === 'host' ? 'forfeit' : 'refund'
    case 'no_show_guest':
      return payer === 'guest' ? 'forfeit' : 'refund'
    case 'cancelled_by_host':
      return lateCancel && payer === 'host' ? 'forfeit' : 'refund'
    case 'cancelled_by_guest':
      return lateCancel && payer === 'guest' ? 'forfeit' : 'refund'
    case 'played':
    case 'expired':
      return 'refund'
  }
}

/** Status of a deposit after settlement: an unpaid deposit is simply waived. */
export function settledDepositStatus(
  current: DepositStatus,
  outcome: DepositOutcome,
): DepositStatus {
  if (current === 'pending') return 'waived'
  if (current === 'paid') return outcome === 'forfeit' ? 'forfeited' : 'refunded'
  return current
}

// ---------------------------------------------------------------------------
// Pitch fee

export type FeeShares = { host: number; guest: number }

/**
 * Splits the pitch fee (integer VND). On an odd amount the host, who booked
 * the pitch, carries the extra dong. loser_pays needs a score; a draw splits.
 */
export function feeShares(
  rule: FeeSplitRule,
  pitchFee: number | null,
  score: { hostScore: number; guestScore: number } | null,
): FeeShares | null {
  if (pitchFee === null) return null
  const even = (): FeeShares => {
    const guest = Math.floor(pitchFee / 2)
    return { host: pitchFee - guest, guest }
  }
  switch (rule) {
    case 'split_even':
      return even()
    case 'host_pays':
      return { host: pitchFee, guest: 0 }
    case 'guest_pays':
      return { host: 0, guest: pitchFee }
    case 'loser_pays':
      if (!score) return null
      if (score.hostScore === score.guestScore) return even()
      return score.hostScore < score.guestScore
        ? { host: pitchFee, guest: 0 }
        : { host: 0, guest: pitchFee }
  }
}

// ---------------------------------------------------------------------------
// Results

export type ResultProposal = {
  outcome: MatchOutcome
  hostScore: number | null
  guestScore: number | null
  proposedBy: MatchSide
  proposedAt: Date
  disputed: boolean
}

export const otherSide = (side: MatchSide): MatchSide => (side === 'host' ? 'guest' : 'host')

export function sameResult(
  a: Pick<ResultProposal, 'outcome' | 'hostScore' | 'guestScore'>,
  b: Pick<ResultProposal, 'outcome' | 'hostScore' | 'guestScore'>,
): boolean {
  return a.outcome === b.outcome && a.hostScore === b.hostScore && a.guestScore === b.guestScore
}

/**
 * What a side's report does to an open proposal: create it, confirm it (both
 * sides said the same), or replace it with a counter-proposal (now disputed).
 */
export function applyResultReport(
  current: ResultProposal | null,
  report: Pick<ResultProposal, 'outcome' | 'hostScore' | 'guestScore'>,
  side: MatchSide,
  now: Date,
):
  | { kind: 'proposed' | 'countered'; proposal: ResultProposal }
  | { kind: 'confirmed' }
  | { kind: 'refused'; code: MatchProblemCode } {
  if (!current) {
    return {
      kind: 'proposed',
      proposal: { ...report, proposedBy: side, proposedAt: now, disputed: false },
    }
  }
  if (current.proposedBy === side) return { kind: 'refused', code: 'result_already_proposed' }
  if (sameResult(current, report)) return { kind: 'confirmed' }
  return {
    kind: 'countered',
    proposal: { ...report, proposedBy: side, proposedAt: now, disputed: true },
  }
}

/** An undisputed proposal nobody answered becomes final after the confirmation window. */
export function autoConfirmDue(p: ResultProposal | null, now: Date): boolean {
  return (
    !!p &&
    !p.disputed &&
    now.getTime() >= p.proposedAt.getTime() + MATCH_RULES.resultConfirmHours * HOUR_MS
  )
}
