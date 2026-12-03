import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DisputeReason,
  DisputeResolution,
  MatchEventCode,
  ObligationKind,
  ObligationStatus,
  SettlementReason,
  WaiverReason,
  WaiverStatus,
} from '@scm/contract'
import {
  DISPUTE_REASONS,
  DISPUTE_RESOLUTIONS,
  MATCH_EVENT_CODES,
  OBLIGATION_KINDS,
  OBLIGATION_STATUSES,
  SETTLEMENT_REASONS,
  WAIVER_REASONS,
  WAIVER_STATUSES,
} from '../src/db/schema-settlement'
import {
  decideObligation,
  decideWaiverAnswer,
  decideWaiverProposal,
  faultOf,
  foldObligation,
  HOUR_MS,
  isFlagged,
  isPastDue,
  MATCH_RULES,
  mayDispute,
  mayResolve,
  netOf,
  newObligation,
  obligationDueAt,
  overdueDue,
  planSettlement,
  settlementReputationDelta,
  TERMINAL_STATUSES,
  waiverReasonForCancel,
  type ObligationActor,
  type ObligationCommand,
  type ObligationLogEntry,
  type ObligationState,
  type SettlementInput,
  type WaiverState,
} from '../src/matches/domain'

const T = new Date('2027-01-10T12:00:00Z')
const h = (n: number) => new Date(T.getTime() + n * HOUR_MS)
const D = 200_000

const input = (over: Partial<SettlementInput> = {}): SettlementInput => ({
  terminal: 'played',
  lateCancel: false,
  depositAmount: D,
  depositPaid: true,
  penaltyWaived: false,
  ...over,
})

describe('contract and database agree on every enum', () => {
  test.each([
    ['ObligationKind', ObligationKind.options, OBLIGATION_KINDS],
    ['ObligationStatus', ObligationStatus.options, OBLIGATION_STATUSES],
    ['SettlementReason', SettlementReason.options, SETTLEMENT_REASONS],
    ['DisputeReason', DisputeReason.options, DISPUTE_REASONS],
    ['DisputeResolution', DisputeResolution.options, DISPUTE_RESOLUTIONS],
    ['WaiverReason', WaiverReason.options, WAIVER_REASONS],
    ['WaiverStatus', WaiverStatus.options, WAIVER_STATUSES],
    ['MatchEventCode', MatchEventCode.options, MATCH_EVENT_CODES],
  ])('%s', (_name, zod, db) => {
    expect([...zod]).toEqual([...db])
  })

  test('no wagering vocabulary in codes', () => {
    const all = [
      ...OBLIGATION_KINDS,
      ...OBLIGATION_STATUSES,
      ...SETTLEMENT_REASONS,
      ...DISPUTE_REASONS,
      ...MATCH_EVENT_CODES,
      ...WAIVER_REASONS,
    ].join(' ')
    expect(all).not.toMatch(/bet|wager|stake|odds|jackpot|winner|loser|prize|gambl/i)
  })
})

describe('fault', () => {
  test.each([
    ['played', false, null],
    ['played', true, null],
    ['expired', false, null],
    ['expired', true, null],
    ['no_show_host', false, 'host'],
    ['no_show_host', true, 'host'],
    ['no_show_guest', false, 'guest'],
    ['no_show_guest', true, 'guest'],
    ['cancelled_by_host', false, null],
    ['cancelled_by_host', true, 'host'],
    ['cancelled_by_guest', false, null],
    ['cancelled_by_guest', true, 'guest'],
  ] as const)('%s late=%s -> %s', (terminal, late, fault) => {
    expect(faultOf(terminal, late)).toBe(fault)
  })
})

describe('settlement plan (Art. 328)', () => {
  test.each([
    ['played', false, 'match_played', 'refund', [['refund', D]], 0],
    ['expired', false, 'expired', 'refund', [['refund', D]], 0],
    ['cancelled_by_host', false, 'cancelled_in_time', 'refund', [['refund', D]], 0],
    ['cancelled_by_guest', false, 'cancelled_in_time', 'refund', [['refund', D]], 0],
    ['no_show_guest', false, 'guest_no_show', 'forfeit', [], -D],
    ['cancelled_by_guest', true, 'guest_late_cancel', 'forfeit', [], -D],
    ['no_show_host', false, 'host_no_show', 'refund', [['double_refund', 2 * D]], D],
    ['cancelled_by_host', true, 'host_late_cancel', 'refund', [['double_refund', 2 * D]], D],
  ] as const)('%s late=%s', (terminal, lateCancel, reason, deposit, obligations, guestNet) => {
    const p = planSettlement(input({ terminal, lateCancel }))
    expect(p).toMatchObject({ reason, deposit, waived: false })
    expect(p.obligations.map((o) => [o.kind, o.amount])).toEqual(obligations)
    expect(p.obligations.every((o) => o.debtor === 'host' && o.creditor === 'guest')).toBe(true)
    expect(p.net).toEqual({ host: 0 - guestNet, guest: guestNet })
  })

  test('a waived penalty is a plain refund, for either side at fault', () => {
    for (const terminal of ['no_show_host', 'no_show_guest'] as const) {
      const p = planSettlement(input({ terminal, penaltyWaived: true }))
      expect(p).toMatchObject({
        fault: terminal === 'no_show_host' ? 'host' : 'guest',
        waived: true,
        reason: 'penalty_waived',
        deposit: 'refund',
        net: { host: 0, guest: 0 },
      })
      expect(p.obligations).toEqual([
        { debtor: 'host', creditor: 'guest', kind: 'refund', amount: D, reason: 'penalty_waived' },
      ])
    }
  })

  test('waiving without a fault changes nothing', () => {
    const p = planSettlement(input({ penaltyWaived: true }))
    expect(p).toMatchObject({ waived: false, reason: 'match_played' })
  })

  test('no deposit, or an unpaid one: nothing is owed', () => {
    expect(planSettlement(input({ depositAmount: 0, terminal: 'no_show_host' }))).toMatchObject({
      deposit: 'none',
      obligations: [],
      net: { host: 0, guest: 0 },
      fault: 'host',
    })
    expect(planSettlement(input({ depositPaid: false, terminal: 'no_show_host' }))).toMatchObject({
      deposit: 'unpaid',
      obligations: [],
    })
  })

  test('boundary amounts: 1 dong, the largest safe deposit, refusals', () => {
    expect(
      planSettlement(input({ depositAmount: 1, terminal: 'no_show_host' })).obligations[0],
    ).toMatchObject({ amount: 2 })
    const max = Math.floor(Number.MAX_SAFE_INTEGER / 2)
    expect(
      planSettlement(input({ depositAmount: max, terminal: 'no_show_host' })).obligations[0]!
        .amount,
    ).toBe(2 * max)
    expect(() =>
      planSettlement(input({ depositAmount: max + 1, terminal: 'no_show_host' })),
    ).toThrow(RangeError)
    // A huge deposit is fine when no double refund is due.
    expect(planSettlement(input({ depositAmount: max + 1 })).obligations[0]!.amount).toBe(max + 1)
    for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => planSettlement(input({ depositAmount: bad }))).toThrow(RangeError)
    }
  })

  test('netOf sums the flows of any obligations', () => {
    expect(netOf(0, [])).toEqual({ host: 0, guest: 0 })
    expect(
      netOf(10, [
        { debtor: 'host', creditor: 'guest', amount: 3 },
        { debtor: 'guest', creditor: 'host', amount: 1 },
      ]),
    ).toEqual({ host: 8, guest: -8 })
  })

  test('obligations fall due 72 h after they arise', () => {
    expect(obligationDueAt(T)).toEqual(h(MATCH_RULES.obligationDueHours))
  })

  const arbInput = fc.record({
    terminal: fc.constantFrom(...TERMINAL_STATUSES),
    lateCancel: fc.boolean(),
    depositAmount: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 10_000_000_000 })),
    depositPaid: fc.boolean(),
    penaltyWaived: fc.boolean(),
  })

  test('property: money is conserved; the at-fault side loses exactly the deposit, never more', () => {
    fc.assert(
      fc.property(arbInput, (i) => {
        const p = planSettlement(i)
        expect(p.net.host + p.net.guest).toBe(0)
        const d = i.depositPaid ? i.depositAmount : 0
        const effective = p.waived ? null : p.fault
        const expectedGuest = effective === 'guest' ? 0 - d : effective === 'host' ? d : 0
        expect(p.net.guest).toBe(expectedGuest)
        expect(Math.abs(p.net.guest)).toBeLessThanOrEqual(i.depositAmount)
        expect(p.obligations.every((o) => Number.isSafeInteger(o.amount) && o.amount > 0)).toBe(
          true,
        )
        // Recomputing the net from the plan's own flows gives the same answer.
        expect(netOf(d, p.obligations)).toEqual(p.net)
      }),
      { numRuns: 2000 },
    )
  })

  test('property: nothing depends on the score (it is not even an input)', () => {
    fc.assert(
      fc.property(arbInput, fc.nat(99), fc.nat(99), (i, a, b) => {
        const withScore = { ...i, hostScore: a, guestScore: b } as SettlementInput
        expect(planSettlement(withScore)).toEqual(planSettlement(i))
      }),
    )
    expect(planSettlement.length).toBe(1)
  })

  test('property: a waiver never makes anyone worse off than no fault', () => {
    fc.assert(
      fc.property(arbInput, (i) => {
        const waived = planSettlement({ ...i, penaltyWaived: true })
        expect(waived.net).toEqual(planSettlement({ ...i, terminal: 'played' }).net)
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// Obligation state machine

const base = () => newObligation(2 * D, h(72))

const run = (
  s: ObligationState,
  actor: ObligationActor,
  cmd: ObligationCommand,
  now: Date = h(1),
) => decideObligation(s, actor, cmd, now)

function must(s: ObligationState, actor: ObligationActor, cmd: ObligationCommand, now = h(1)) {
  const d = run(s, actor, cmd, now)
  if (!d.ok) throw new Error(d.code)
  return d.next
}

describe('obligation lifecycle', () => {
  test('a new obligation is pending, version 1; zero or bad amounts are refused', () => {
    expect(base()).toMatchObject({ status: 'pending', version: 1, overdueAt: null })
    expect(() => newObligation(0, T)).toThrow(RangeError)
    expect(() => newObligation(-5, T)).toThrow(RangeError)
    expect(() => newObligation(1.5, T)).toThrow(RangeError)
  })

  test('mark paid: debtor only, keeps the first time, a new reference is a change', () => {
    expect(run(base(), 'creditor', { type: 'mark_paid', bankReference: null })).toEqual({
      ok: false,
      code: 'not_obligation_debtor',
    })
    const a = run(base(), 'debtor', { type: 'mark_paid', bankReference: 'FT1' }, h(5))
    expect(a).toMatchObject({ ok: true, event: 'settlement_obligation_marked_paid' })
    const s = must(base(), 'debtor', { type: 'mark_paid', bankReference: 'FT1' }, h(5))
    expect(s).toMatchObject({ markedPaidAt: h(5), bankReference: 'FT1', version: 2 })
    expect(run(s, 'debtor', { type: 'mark_paid', bankReference: 'FT1' }, h(9))).toEqual({
      ok: true,
      next: s,
      event: null,
    })
    const s2 = must(s, 'debtor', { type: 'mark_paid', bankReference: 'FT2' }, h(9))
    expect(s2).toMatchObject({ markedPaidAt: h(5), bankReference: 'FT2', version: 3 })
    const paid = must(s, 'creditor', { type: 'confirm_receipt' })
    expect(run(paid, 'debtor', { type: 'mark_paid', bankReference: null })).toMatchObject({
      code: 'obligation_not_pending',
    })
  })

  test('confirm receipt: creditor only; late is judged by the debtor report, else by now', () => {
    expect(run(base(), 'debtor', { type: 'confirm_receipt' })).toMatchObject({
      code: 'not_obligation_creditor',
    })
    // Exactly at the due instant is not late; one millisecond after is.
    const due = h(72)
    expect(must(base(), 'creditor', { type: 'confirm_receipt' }, due).settledLate).toBe(false)
    expect(
      must(base(), 'creditor', { type: 'confirm_receipt' }, new Date(due.getTime() + 1))
        .settledLate,
    ).toBe(true)
    const reported = must(base(), 'debtor', { type: 'mark_paid', bankReference: null }, h(10))
    expect(must(reported, 'creditor', { type: 'confirm_receipt' }, h(500)).settledLate).toBe(false)
    const paid = must(base(), 'creditor', { type: 'confirm_receipt' })
    expect(run(paid, 'creditor', { type: 'confirm_receipt' })).toMatchObject({ event: null })
    const disputed = must(base(), 'debtor', { type: 'open_dispute', reason: 'other' })
    expect(run(disputed, 'creditor', { type: 'confirm_receipt' })).toMatchObject({
      code: 'obligation_not_pending',
    })
  })

  test('dispute reasons: who may raise what', () => {
    const reported = must(base(), 'debtor', { type: 'mark_paid', bankReference: null })
    const table: Array<[ObligationActor, DisputeReason, ObligationState, boolean]> = [
      ['creditor', 'not_received', reported, true],
      ['creditor', 'not_received', base(), false],
      ['debtor', 'not_received', reported, false],
      ['debtor', 'already_paid', base(), true],
      ['creditor', 'already_paid', base(), false],
      ['debtor', 'amount_incorrect', base(), true],
      ['creditor', 'outcome_contested', base(), true],
      ['creditor', 'other', base(), true],
      ['operator', 'other', base(), false],
      ['system', 'other', base(), false],
    ]
    for (const [actor, reason, s, allowed] of table) {
      expect(mayDispute(actor, reason, s), `${actor} ${reason}`).toBe(allowed)
    }
    expect(run(base(), 'creditor', { type: 'open_dispute', reason: 'not_received' })).toMatchObject(
      {
        code: 'dispute_reason_not_allowed',
      },
    )
    expect(run(base(), 'operator', { type: 'open_dispute', reason: 'other' })).toMatchObject({
      code: 'invalid_transition',
    })
    const d = must(base(), 'creditor', { type: 'open_dispute', reason: 'other' }, h(3))
    expect(d).toMatchObject({
      status: 'disputed',
      dispute: { reason: 'other', openedBy: 'creditor', openedAt: h(3) },
    })
    expect(run(d, 'creditor', { type: 'open_dispute', reason: 'other' })).toMatchObject({
      event: null,
    })
    expect(run(d, 'debtor', { type: 'open_dispute', reason: 'other' })).toMatchObject({
      code: 'obligation_not_pending',
    })
  })

  test('resolutions: each side may only concede; the operator may decide anything', () => {
    const table: Array<[ObligationActor, DisputeResolution, boolean]> = [
      ['debtor', 'unpaid', true],
      ['debtor', 'paid', false],
      ['debtor', 'written_off', false],
      ['creditor', 'paid', true],
      ['creditor', 'written_off', true],
      ['creditor', 'unpaid', false],
      ['operator', 'paid', true],
      ['operator', 'unpaid', true],
      ['operator', 'written_off', true],
      ['system', 'paid', false],
    ]
    for (const [actor, outcome, allowed] of table) {
      expect(mayResolve(actor, outcome), `${actor} ${outcome}`).toBe(allowed)
    }
    const reported = must(base(), 'debtor', { type: 'mark_paid', bankReference: 'X' }, h(80))
    const d = must(reported, 'creditor', { type: 'open_dispute', reason: 'not_received' })
    expect(run(d, 'debtor', { type: 'resolve_dispute', outcome: 'paid' })).toMatchObject({
      code: 'resolution_not_allowed',
    })
    const unpaid = must(d, 'debtor', { type: 'resolve_dispute', outcome: 'unpaid' }, h(90))
    expect(unpaid).toMatchObject({
      status: 'pending',
      markedPaidAt: null,
      bankReference: null,
      dispute: null,
      resolution: 'unpaid',
      resolvedBy: 'debtor',
      resolvedAt: h(90),
    })
    // Replay of the same resolution: no change. Another one: not disputed.
    expect(run(unpaid, 'debtor', { type: 'resolve_dispute', outcome: 'unpaid' })).toMatchObject({
      event: null,
    })
    expect(run(unpaid, 'operator', { type: 'resolve_dispute', outcome: 'paid' })).toMatchObject({
      code: 'obligation_not_disputed',
    })
    const paid = must(d, 'operator', { type: 'resolve_dispute', outcome: 'paid' }, h(95))
    expect(paid).toMatchObject({ status: 'paid_confirmed', confirmedAt: h(95), settledLate: true })
    const off = must(d, 'creditor', { type: 'resolve_dispute', outcome: 'written_off' })
    expect(off).toMatchObject({ status: 'written_off', resolution: 'written_off' })
  })

  test('write off: creditor, operator or system (waiver); not the debtor', () => {
    expect(run(base(), 'debtor', { type: 'write_off' })).toMatchObject({
      code: 'not_obligation_creditor',
    })
    for (const actor of ['creditor', 'operator', 'system'] as const) {
      const s = must(base(), actor, { type: 'write_off' }, h(4))
      expect(s).toMatchObject({ status: 'written_off', resolvedBy: actor, resolvedAt: h(4) })
      expect(run(s, actor, { type: 'write_off' })).toMatchObject({ event: null })
    }
    const d = must(base(), 'debtor', { type: 'open_dispute', reason: 'other' })
    expect(run(d, 'creditor', { type: 'write_off' })).toMatchObject({
      code: 'obligation_not_pending',
    })
  })

  test('overdue: system only, at the exact due instant, once, never after a report', () => {
    expect(run(base(), 'creditor', { type: 'mark_overdue' })).toMatchObject({
      code: 'invalid_transition',
    })
    const due = h(72)
    const early = new Date(due.getTime() - 1)
    expect(overdueDue(base(), early)).toBe(false)
    expect(run(base(), 'system', { type: 'mark_overdue' }, early)).toMatchObject({ event: null })
    expect(overdueDue(base(), due)).toBe(true)
    const s = must(base(), 'system', { type: 'mark_overdue' }, due)
    expect(s.overdueAt).toEqual(due)
    expect(run(s, 'system', { type: 'mark_overdue' }, h(100))).toMatchObject({ event: null })
    const reported = must(base(), 'debtor', { type: 'mark_paid', bankReference: null })
    expect(overdueDue(reported, h(500))).toBe(false)
    const disputed = must(base(), 'debtor', { type: 'open_dispute', reason: 'other' })
    expect(overdueDue(disputed, h(500))).toBe(false)
  })

  test('past due (live) and flagged (recorded) differ', () => {
    const due = h(72)
    expect(isPastDue(base(), new Date(due.getTime() - 1))).toBe(false)
    expect(isPastDue(base(), due)).toBe(true)
    expect(isFlagged(base())).toBe(false)
    const over = must(base(), 'system', { type: 'mark_overdue' }, due)
    expect(isFlagged(over)).toBe(true)
    const reported = must(over, 'debtor', { type: 'mark_paid', bankReference: null }, h(80))
    expect(isFlagged(reported)).toBe(false)
    expect(isPastDue(reported, h(80))).toBe(false)
  })

  test('reputation deltas', () => {
    const due = h(72)
    const over = must(base(), 'system', { type: 'mark_overdue' }, due)
    expect(settlementReputationDelta(null, base())).toEqual({
      overdue: 0,
      settled: 0,
      settledLate: 0,
    })
    expect(settlementReputationDelta(base(), over)).toEqual({
      overdue: 1,
      settled: 0,
      settledLate: 0,
    })
    const paidLate = must(over, 'creditor', { type: 'confirm_receipt' }, h(80))
    expect(settlementReputationDelta(over, paidLate)).toEqual({
      overdue: -1,
      settled: 1,
      settledLate: 1,
    })
    const paidOnTime = must(base(), 'creditor', { type: 'confirm_receipt' }, h(10))
    expect(settlementReputationDelta(base(), paidOnTime)).toEqual({
      overdue: 0,
      settled: 1,
      settledLate: 0,
    })
    expect(settlementReputationDelta(paidOnTime, paidOnTime)).toEqual({
      overdue: 0,
      settled: 0,
      settledLate: 0,
    })
    const frozen = must(over, 'creditor', { type: 'open_dispute', reason: 'other' })
    expect(settlementReputationDelta(over, frozen).overdue).toBe(-1)
  })

  test('fold rebuilds the state; a refused entry in a log is an error', () => {
    const log: ObligationLogEntry[] = [
      { actor: 'system', command: { type: 'mark_overdue' }, at: h(72) },
      { actor: 'debtor', command: { type: 'mark_paid', bankReference: 'R' }, at: h(73) },
      { actor: 'creditor', command: { type: 'open_dispute', reason: 'not_received' }, at: h(74) },
      { actor: 'operator', command: { type: 'resolve_dispute', outcome: 'paid' }, at: h(75) },
    ]
    expect(foldObligation({ amount: 2 * D, dueAt: h(72) }, log)).toMatchObject({
      status: 'paid_confirmed',
      version: 5,
      settledLate: true,
      overdueAt: h(72),
    })
    expect(() =>
      foldObligation({ amount: D, dueAt: h(72) }, [
        { actor: 'debtor', command: { type: 'confirm_receipt' }, at: h(1) },
      ]),
    ).toThrow(/not_obligation_creditor/)
  })
})

// ---------------------------------------------------------------------------
// Properties of the obligation machine

const arbActor = fc.constantFrom<ObligationActor>('debtor', 'creditor', 'operator', 'system')
const arbCommand: fc.Arbitrary<ObligationCommand> = fc.oneof(
  fc.record({
    type: fc.constant('mark_paid' as const),
    bankReference: fc.constantFrom(null, 'FT1', 'FT2'),
  }),
  fc.constant({ type: 'confirm_receipt' as const }),
  fc.record({
    type: fc.constant('open_dispute' as const),
    reason: fc.constantFrom(...DISPUTE_REASONS),
  }),
  fc.record({
    type: fc.constant('resolve_dispute' as const),
    outcome: fc.constantFrom(...DISPUTE_RESOLUTIONS),
  }),
  fc.constant({ type: 'write_off' as const }),
  fc.constant({ type: 'mark_overdue' as const }),
)
const arbStep = fc.record({
  actor: arbActor,
  command: arbCommand,
  dh: fc.integer({ min: 0, max: 48 }),
})

function invariant(s: ObligationState) {
  expect(OBLIGATION_STATUSES).toContain(s.status)
  expect(s.status === 'disputed').toBe(s.dispute !== null)
  expect(s.status === 'paid_confirmed').toBe(s.confirmedAt !== null)
  if (s.settledLate) expect(s.status).toBe('paid_confirmed')
  if (s.bankReference !== null) expect(s.markedPaidAt).not.toBeNull()
  expect(s.resolvedBy === null).toBe(s.resolvedAt === null)
  if (s.resolution !== null) expect(s.resolvedBy).not.toBeNull()
  expect(s.amount).toBe(2 * D) // amounts never change
}

describe('obligation properties', () => {
  test('random command sequences: never an invalid state; version counts the changes', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 40 }), (steps) => {
        let s = base()
        let now = T
        let changes = 0
        let overdue = 0
        let settled = 0
        let settledLate = 0
        const log: ObligationLogEntry[] = []
        for (const { actor, command, dh } of steps) {
          now = new Date(now.getTime() + dh * HOUR_MS)
          const d = decideObligation(s, actor, command, now)
          if (!d.ok) {
            expect(d.code).toMatch(/^[a-z_]+$/)
            continue
          }
          if (d.event) {
            changes++
            log.push({ actor, command, at: now })
            const delta = settlementReputationDelta(s, d.next)
            overdue += delta.overdue
            settled += delta.settled
            settledLate += delta.settledLate
          } else {
            expect(d.next).toBe(s)
          }
          s = d.next
          invariant(s)
          // Replaying the command that just applied is always a no-op.
          const again = decideObligation(s, actor, command, now)
          if (again.ok && again.event && command.type !== 'mark_paid') {
            // Only a changed bank reference may repeat with effect.
            throw new Error(`not idempotent: ${command.type}`)
          }
          // Reputation counters equal the projection at every step.
          expect(overdue).toBe(isFlagged(s) ? 1 : 0)
          expect(settled).toBe(s.status === 'paid_confirmed' ? 1 : 0)
          expect(settledLate).toBe(s.status === 'paid_confirmed' && s.settledLate ? 1 : 0)
        }
        expect(s.version).toBe(1 + changes)
        // The projection can always be rebuilt from its log.
        expect(foldObligation({ amount: 2 * D, dueAt: h(72) }, log)).toEqual(s)
      }),
      { numRuns: 1500 },
    )
  })

  test('terminal states stay terminal except through a dispute resolution', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 30 }), (steps) => {
        let s = base()
        let now = T
        let seenPaid = false
        for (const { actor, command, dh } of steps) {
          now = new Date(now.getTime() + dh * HOUR_MS)
          const d = decideObligation(s, actor, command, now)
          if (!d.ok) continue
          if (seenPaid) expect(d.next.status).toBe('paid_confirmed')
          s = d.next
          if (s.status === 'paid_confirmed') seenPaid = true
        }
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// Waivers

const waiverCtx = (over: Partial<Parameters<typeof decideWaiverProposal>[0]> = {}) => ({
  fault: 'host' as const,
  waived: false,
  depositPaid: true,
  penaltyObligationPending: true,
  ...over,
})

describe('waivers', () => {
  test('proposal: only while a paid penalty is in force and unpaid', () => {
    for (const over of [{ fault: null }, { waived: true }, { depositPaid: false }]) {
      expect(decideWaiverProposal(waiverCtx(over), null, 'host', 'weather', T)).toEqual({
        ok: false,
        code: 'no_penalty_to_waive',
      })
    }
    expect(
      decideWaiverProposal(
        waiverCtx({ penaltyObligationPending: false }),
        null,
        'host',
        'weather',
        T,
      ),
    ).toEqual({ ok: false, code: 'obligation_not_pending' })
    const ok = decideWaiverProposal(waiverCtx(), null, 'host', 'weather', T)
    expect(ok).toEqual({
      ok: true,
      changed: true,
      next: {
        status: 'proposed',
        proposedBy: 'host',
        reason: 'weather',
        proposedAt: T,
        answeredAt: null,
      },
    })
    // Guest at fault: there is no double refund (null), the proposal is fine.
    expect(
      decideWaiverProposal(
        waiverCtx({ fault: 'guest', penaltyObligationPending: null }),
        null,
        'guest',
        'mutual_agreement',
        T,
      ),
    ).toMatchObject({ ok: true })
  })

  const proposed: WaiverState = {
    status: 'proposed',
    proposedBy: 'host',
    reason: 'weather',
    proposedAt: T,
    answeredAt: null,
  }

  test('one open proposal at a time; the same proposal again is a no-op; after a decline, a new one', () => {
    expect(decideWaiverProposal(waiverCtx(), proposed, 'host', 'weather', h(1))).toEqual({
      ok: true,
      changed: false,
      next: proposed,
    })
    expect(decideWaiverProposal(waiverCtx(), proposed, 'guest', 'weather', h(1))).toEqual({
      ok: false,
      code: 'waiver_already_proposed',
    })
    expect(decideWaiverProposal(waiverCtx(), proposed, 'host', 'venue_closed', h(1))).toEqual({
      ok: false,
      code: 'waiver_already_proposed',
    })
    const declined = { ...proposed, status: 'declined' as const, answeredAt: h(1) }
    expect(
      decideWaiverProposal(waiverCtx(), declined, 'guest', 'mutual_agreement', h(2)),
    ).toMatchObject({
      ok: true,
      changed: true,
      next: { proposedBy: 'guest', status: 'proposed' },
    })
  })

  test('answers: the other side only, once; a replay of the same answer is a no-op', () => {
    expect(decideWaiverAnswer(null, 'guest', true, T)).toEqual({
      ok: false,
      code: 'no_waiver_to_answer',
    })
    expect(decideWaiverAnswer(proposed, 'host', true, T)).toEqual({
      ok: false,
      code: 'cannot_answer_own_waiver',
    })
    const accepted = decideWaiverAnswer(proposed, 'guest', true, h(1))
    expect(accepted).toMatchObject({
      ok: true,
      changed: true,
      next: { status: 'accepted', answeredAt: h(1) },
    })
    const acc = (accepted as { next: WaiverState }).next
    expect(decideWaiverAnswer(acc, 'guest', true, h(2))).toMatchObject({ ok: true, changed: false })
    expect(decideWaiverAnswer(acc, 'guest', false, h(2))).toEqual({
      ok: false,
      code: 'no_waiver_to_answer',
    })
    expect(decideWaiverAnswer(acc, 'host', true, h(2))).toEqual({
      ok: false,
      code: 'no_waiver_to_answer',
    })
    expect(decideWaiverAnswer(proposed, 'guest', false, h(1))).toMatchObject({
      next: { status: 'declined' },
    })
  })

  test('cancel reasons map to waiver reasons', () => {
    expect(waiverReasonForCancel('team_decision')).toBeNull()
    expect(waiverReasonForCancel('weather')).toBe('weather')
    expect(waiverReasonForCancel('venue_closed')).toBe('venue_closed')
  })
})
