import { MatchPostInput, type MatchStatus } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  acceptBy,
  applyResultReport,
  autoConfirmDue,
  decide,
  depositDueAt,
  depositOutcome,
  depositPayers,
  dueTimeout,
  feeShares,
  isTerminal,
  lateCancelFrom,
  MATCH_RULES,
  settledDepositStatus,
  TERMINAL_STATUSES,
  type MatchActor,
  type MatchCommand,
  type MatchFacts,
  type ResultProposal,
} from '../src/matches/domain'

const H = 3_600_000
const START = new Date('2026-12-20T12:00:00Z')
const at = (hoursFromStart: number) => new Date(START.getTime() + hoursFromStart * H)

const match = (over: Partial<MatchFacts> = {}): MatchFacts => ({
  status: 'open',
  startsAt: START,
  endsAt: at(1.5),
  depositAmount: 200_000,
  hostDeposit: false,
  lateCancelHours: 24,
  depositDueAt: null,
  ...over,
})

const STATUSES: MatchStatus[] = [
  'draft',
  'open',
  'pending_deposit',
  'confirmed',
  ...TERMINAL_STATUSES,
]
const ACTORS: MatchActor[] = ['host', 'guest', 'outsider', 'system']
const COMMANDS: MatchCommand[] = [
  { type: 'open' },
  { type: 'accept' },
  { type: 'cancel' },
  { type: 'deposits_paid' },
  { type: 'finalize', outcome: 'played' },
  { type: 'finalize', outcome: 'no_show_host' },
  { type: 'finalize', outcome: 'no_show_guest' },
]
const key = (c: MatchCommand) => (c.type === 'finalize' ? `finalize:${c.outcome}` : c.type)

/** Every allowed (status, actor, command) and where it leads. Everything else is refused. */
const ALLOWED: Record<string, MatchStatus> = {
  'draft|host|open': 'open',
  'draft|host|cancel': 'cancelled_by_host',
  'open|host|cancel': 'cancelled_by_host',
  'open|outsider|accept': 'pending_deposit',
  'pending_deposit|host|cancel': 'cancelled_by_host',
  'pending_deposit|guest|cancel': 'cancelled_by_guest',
  'pending_deposit|system|deposits_paid': 'confirmed',
  'confirmed|host|cancel': 'cancelled_by_host',
  'confirmed|guest|cancel': 'cancelled_by_guest',
  ...Object.fromEntries(
    ['host', 'guest', 'system'].flatMap((a) =>
      ['played', 'no_show_host', 'no_show_guest'].map((o) => [`confirmed|${a}|finalize:${o}`, o]),
    ),
  ),
}

// Times at which the timing guards pass: setup well before kick-off, results after it.
const nowFor = (c: MatchCommand) => (c.type === 'finalize' ? at(2) : at(-48))

describe('decide: every status x actor x command', () => {
  for (const status of STATUSES) {
    for (const actor of ACTORS) {
      for (const cmd of COMMANDS) {
        const k = `${status}|${actor}|${key(cmd)}`
        test(k, () => {
          const d = decide(match({ status }), actor, cmd, nowFor(cmd))
          if (k in ALLOWED) expect(d).toMatchObject({ ok: true, next: ALLOWED[k] })
          else expect(d.ok).toBe(false)
        })
      }
    }
  }
})

describe('refusal codes', () => {
  const early = at(-48)
  test.each([
    ['open', 'guest', { type: 'open' }, 'not_host'],
    ['open', 'host', { type: 'open' }, 'match_not_draft'],
    ['open', 'host', { type: 'accept' }, 'own_match'],
    ['open', 'system', { type: 'accept' }, 'invalid_transition'],
    ['confirmed', 'guest', { type: 'accept' }, 'match_not_open'],
    ['confirmed', 'outsider', { type: 'accept' }, 'match_not_open'],
    ['confirmed', 'outsider', { type: 'cancel' }, 'not_a_participant'],
    ['confirmed', 'system', { type: 'cancel' }, 'invalid_transition'],
    ['played', 'host', { type: 'cancel' }, 'invalid_transition'],
    ['open', 'guest', { type: 'cancel' }, 'not_host'],
    ['confirmed', 'host', { type: 'deposits_paid' }, 'invalid_transition'],
    ['confirmed', 'outsider', { type: 'finalize', outcome: 'played' }, 'not_a_participant'],
    ['pending_deposit', 'host', { type: 'finalize', outcome: 'played' }, 'match_not_confirmed'],
    ['confirmed', 'host', { type: 'expire' }, 'invalid_transition'],
  ] as const)('%s / %s / %o -> %s', (status, actor, cmd, code) => {
    expect(decide(match({ status }), actor, cmd, early)).toEqual({ ok: false, code })
  })

  test('results cannot be reported before kick-off', () => {
    const d = decide(
      match({ status: 'confirmed' }),
      'host',
      { type: 'finalize', outcome: 'played' },
      at(-0.1),
    )
    expect(d).toEqual({ ok: false, code: 'match_not_started' })
  })

  test('nobody cancels after kick-off', () => {
    for (const status of ['draft', 'open', 'pending_deposit', 'confirmed'] as const) {
      expect(decide(match({ status }), 'host', { type: 'cancel' }, at(0))).toEqual({
        ok: false,
        code: 'match_already_started',
      })
    }
  })
})

describe('deadlines', () => {
  test('acceptance closes 3h before kick-off, with or without a deposit', () => {
    expect(acceptBy(match())).toEqual(at(-3))
    expect(acceptBy(match({ depositAmount: 0 }))).toEqual(at(-3))
    expect(decide(match({ depositAmount: 0 }), 'outsider', { type: 'accept' }, at(-3.01)).ok).toBe(
      true,
    )
    expect(decide(match({ depositAmount: 0 }), 'outsider', { type: 'accept' }, at(-3))).toEqual({
      ok: false,
      code: 'accept_window_closed',
    })
    const m = match()
    expect(decide(m, 'outsider', { type: 'accept' }, at(-3.01)).ok).toBe(true)
    expect(decide(m, 'outsider', { type: 'accept' }, at(-3))).toEqual({
      ok: false,
      code: 'deposit_deadline_passed',
    })
    expect(decide(match({ depositAmount: 0 }), 'outsider', { type: 'accept' }, at(-1))).toEqual({
      ok: false,
      code: 'accept_window_closed',
    })
    expect(decide(match({ status: 'draft' }), 'host', { type: 'open' }, at(-2))).toEqual({
      ok: false,
      code: 'accept_window_closed',
    })
  })

  test('accepting without a deposit confirms at once', () => {
    expect(
      decide(match({ depositAmount: 0 }), 'outsider', { type: 'accept' }, at(-48)),
    ).toMatchObject({
      ok: true,
      next: 'confirmed',
    })
  })

  test('deposit due 24h after acceptance, capped at 3h before kick-off', () => {
    expect(depositDueAt(at(-100), START)).toEqual(at(-76))
    expect(depositDueAt(at(-10), START)).toEqual(at(-3))
  })

  test('expiry: open posts at the accept cut-off, unpaid deposits at their due time', () => {
    expect(dueTimeout(match(), at(-3.5))).toBeNull()
    expect(dueTimeout(match(), at(-3))).toEqual({ type: 'expire' })
    expect(dueTimeout(match({ status: 'draft' }), at(-3))).toEqual({ type: 'expire' })
    const pending = match({ status: 'pending_deposit', depositDueAt: at(-20) })
    expect(dueTimeout(pending, at(-21))).toBeNull()
    expect(dueTimeout(pending, at(-20))).toEqual({ type: 'expire' })
    expect(dueTimeout(match({ status: 'pending_deposit' }), at(5))).toBeNull()
    expect(dueTimeout(match({ status: 'confirmed' }), at(5))).toBeNull()
    expect(decide(match(), 'host', { type: 'expire' }, at(5))).toEqual({
      ok: false,
      code: 'invalid_transition',
    })
  })

  test('late cancel: only a confirmed match, inside the window', () => {
    const m = match({ status: 'confirmed', lateCancelHours: 24 })
    expect(lateCancelFrom(m)).toEqual(at(-24))
    expect(decide(m, 'guest', { type: 'cancel' }, at(-25))).toMatchObject({ lateCancel: false })
    expect(decide(m, 'guest', { type: 'cancel' }, at(-24))).toMatchObject({ lateCancel: true })
    expect(
      decide(match({ status: 'pending_deposit' }), 'guest', { type: 'cancel' }, at(-1)),
    ).toMatchObject({ lateCancel: false })
    expect(
      decide(
        match({ status: 'confirmed', lateCancelHours: 0 }),
        'host',
        { type: 'cancel' },
        at(-0.5),
      ),
    ).toMatchObject({ lateCancel: false })
  })
})

describe('deposits', () => {
  test('who pays', () => {
    expect(depositPayers(match({ depositAmount: 0 }))).toEqual([])
    expect(depositPayers(match())).toEqual(['guest'])
    expect(depositPayers(match({ hostDeposit: true }))).toEqual(['guest', 'host'])
  })

  test('outcome per terminal state and payer', () => {
    const table: Array<[(typeof TERMINAL_STATUSES)[number], boolean, string, string]> = [
      ['played', false, 'refund', 'refund'],
      ['expired', false, 'refund', 'refund'],
      ['no_show_host', false, 'forfeit', 'refund'],
      ['no_show_guest', false, 'refund', 'forfeit'],
      ['cancelled_by_host', false, 'refund', 'refund'],
      ['cancelled_by_host', true, 'forfeit', 'refund'],
      ['cancelled_by_guest', false, 'refund', 'refund'],
      ['cancelled_by_guest', true, 'refund', 'forfeit'],
    ]
    for (const [terminal, late, host, guest] of table) {
      expect([
        depositOutcome(terminal, 'host', late),
        depositOutcome(terminal, 'guest', late),
      ]).toEqual([host, guest])
    }
  })

  test('settlement: unpaid is waived, paid is refunded or forfeited, settled stays', () => {
    expect(settledDepositStatus('pending', 'forfeit')).toBe('waived')
    expect(settledDepositStatus('paid', 'refund')).toBe('refunded')
    expect(settledDepositStatus('paid', 'forfeit')).toBe('forfeited')
    expect(settledDepositStatus('refunded', 'forfeit')).toBe('refunded')
  })

  test('terminal statuses', () => {
    expect(STATUSES.filter(isTerminal)).toEqual([...TERMINAL_STATUSES])
  })
})

describe('pitch fee split (integer VND)', () => {
  test.each([
    ['split_even', 500_001, null, { host: 250_001, guest: 250_000 }],
    ['host_pays', 500_000, null, { host: 500_000, guest: 0 }],
    ['guest_pays', 500_000, null, { host: 0, guest: 500_000 }],
    ['loser_pays', 500_000, null, null],
    ['loser_pays', 500_000, { hostScore: 1, guestScore: 3 }, { host: 500_000, guest: 0 }],
    ['loser_pays', 500_000, { hostScore: 4, guestScore: 3 }, { host: 0, guest: 500_000 }],
    ['loser_pays', 500_001, { hostScore: 2, guestScore: 2 }, { host: 250_001, guest: 250_000 }],
  ] as const)('%s %d %o', (rule, fee, score, expected) => {
    expect(feeShares(rule, fee, score)).toEqual(expected)
  })

  test('no pitch fee, no split', () => {
    expect(feeShares('split_even', null, null)).toBeNull()
  })
})

describe('result reports', () => {
  const played = { outcome: 'played' as const, hostScore: 3, guestScore: 2 }
  const t0 = at(2)

  test('first report proposes, same report from the other side confirms', () => {
    const first = applyResultReport(null, played, 'host', t0)
    expect(first).toMatchObject({
      kind: 'proposed',
      proposal: { proposedBy: 'host', disputed: false },
    })
    const proposal = (first as { proposal: ResultProposal }).proposal
    expect(applyResultReport(proposal, played, 'guest', t0)).toEqual({ kind: 'confirmed' })
    expect(applyResultReport(proposal, played, 'host', t0)).toEqual({
      kind: 'refused',
      code: 'result_already_proposed',
    })
  })

  test('a different report counters and marks the result disputed', () => {
    const proposal: ResultProposal = {
      ...played,
      proposedBy: 'host',
      proposedAt: t0,
      disputed: false,
    }
    const r = applyResultReport(proposal, { ...played, guestScore: 3 }, 'guest', t0)
    expect(r).toMatchObject({
      kind: 'countered',
      proposal: { proposedBy: 'guest', disputed: true, guestScore: 3 },
    })
  })

  test('auto-confirm 48h after the match ends, never when disputed', () => {
    const ends = at(1.5)
    const p: ResultProposal = { ...played, proposedBy: 'host', proposedAt: t0, disputed: false }
    expect(autoConfirmDue(null, ends, at(100))).toBe(false)
    // reported during the match: the clock starts at the end of the match
    const during: ResultProposal = { ...p, proposedAt: at(0.5) }
    expect(autoConfirmDue(during, ends, at(49.49))).toBe(false)
    expect(autoConfirmDue(during, ends, at(49.5))).toBe(true)
    // reported after the end: the other side still gets the full window
    expect(autoConfirmDue(p, ends, at(49))).toBe(false)
    expect(autoConfirmDue(p, ends, at(50))).toBe(true)
    expect(autoConfirmDue({ ...p, disputed: true }, ends, at(500))).toBe(false)
  })

  test('the default late-cancel window matches the contract default', () => {
    expect(MATCH_RULES.lateCancelDefaultHours).toBe(24)
    expect(MatchPostInput.shape.lateCancelHours.parse(undefined)).toBe(
      MATCH_RULES.lateCancelDefaultHours,
    )
  })
})
