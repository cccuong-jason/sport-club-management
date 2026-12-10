import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  canAppeal,
  decideDispute,
  DEFAULT_RESULT_DISPUTE_CONFIG,
  disputeEventParams,
  finalizationDue,
  foldResultDispute,
  isValidVerdict,
  openDispute,
  ResultDisputeConfig,
  sameVerdict,
  type DisputeCommand,
  type DisputeLogEntry,
  type DisputeVerdict,
  type ResultDisputeState,
} from '../src/matches/domain/result-dispute'

/*
 * Disputed results (ADR 0041), the pure rules: every transition, every refusal, replays,
 * and the fold that rebuilds the projection from match_events.
 */

const H = 3_600_000
const T0 = new Date('2027-06-01T12:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)

const hostClaim = { outcome: 'played' as const, hostScore: 2, guestScore: 1, at: at(0) }
const guestClaim = { outcome: 'played' as const, hostScore: 1, guestScore: 2, at: at(1) }
const opened = () =>
  openDispute({ side: 'host', claim: hostClaim }, { side: 'guest', claim: guestClaim }, at(1))

const RESULT: DisputeVerdict = { verdict: 'result', outcome: 'played', hostScore: 2, guestScore: 1 }
const VOID: DisputeVerdict = { verdict: 'void' }
const decideResult: DisputeCommand = { type: 'decide', verdict: RESULT, reason: 'checkin_evidence' }
const decideVoid: DisputeCommand = { type: 'decide', verdict: VOID, reason: 'conflicting_evidence' }

function run(s: ResultDisputeState, cmd: DisputeCommand, now: Date) {
  const r = decideDispute(s, cmd, now)
  if (!r.ok) throw new Error(`refused: ${r.code}`)
  return r
}
const refusal = (s: ResultDisputeState, cmd: DisputeCommand, now: Date) => {
  const r = decideDispute(s, cmd, now)
  return r.ok ? null : r.code
}

describe('config', () => {
  test('defaults to a 72 h appeal window and validates bounds', () => {
    expect(DEFAULT_RESULT_DISPUTE_CONFIG).toEqual({ appealWindowHours: 72 })
    expect(ResultDisputeConfig.safeParse({ appealWindowHours: 0 }).success).toBe(false)
    expect(ResultDisputeConfig.safeParse({ appealWindowHours: 721 }).success).toBe(false)
    expect(ResultDisputeConfig.safeParse({ appealWindowHours: 1.5 }).success).toBe(false)
  })
})

describe('openDispute', () => {
  test('both claims, open, version 1', () => {
    const s = opened()
    expect(s).toMatchObject({
      status: 'open',
      openedAt: at(1),
      claims: { host: hostClaim, guest: guestClaim },
      decision: null,
      appeal: null,
      version: 1,
    })
  })
  test('needs both sides', () => {
    expect(() =>
      openDispute({ side: 'host', claim: hostClaim }, { side: 'host', claim: guestClaim }, at(1)),
    ).toThrow(RangeError)
  })
})

describe('verdicts', () => {
  test('scores: both or neither, played only, 0..99 integers', () => {
    expect(isValidVerdict(VOID)).toBe(true)
    expect(isValidVerdict(RESULT)).toBe(true)
    expect(isValidVerdict({ ...RESULT, hostScore: null, guestScore: null })).toBe(true)
    expect(isValidVerdict({ ...RESULT, guestScore: null })).toBe(false)
    expect(isValidVerdict({ ...RESULT, hostScore: null })).toBe(false)
    expect(
      isValidVerdict({ verdict: 'result', outcome: 'no_show_guest', hostScore: 3, guestScore: 0 }),
    ).toBe(false)
    expect(
      isValidVerdict({
        verdict: 'result',
        outcome: 'no_show_host',
        hostScore: null,
        guestScore: null,
      }),
    ).toBe(true)
    expect(isValidVerdict({ ...RESULT, hostScore: 100 })).toBe(false)
    expect(isValidVerdict({ ...RESULT, hostScore: -1 })).toBe(false)
    expect(isValidVerdict({ ...RESULT, hostScore: 1.5 })).toBe(false)
  })
  test('sameVerdict compares outcome and scores; voids are equal', () => {
    expect(sameVerdict(VOID, { verdict: 'void' })).toBe(true)
    expect(sameVerdict(VOID, RESULT)).toBe(false)
    expect(sameVerdict(RESULT, { ...RESULT })).toBe(true)
    expect(sameVerdict(RESULT, { ...RESULT, guestScore: 2 })).toBe(false)
    expect(sameVerdict(RESULT, { ...RESULT, outcome: 'no_show_host' } as DisputeVerdict)).toBe(
      false,
    )
  })
})

describe('while open', () => {
  test('a changed claim is an event; the same claim is a replay', () => {
    const s = opened()
    const r = run(
      s,
      { type: 'claim', side: 'guest', claim: { ...guestClaim, guestScore: 3 } },
      at(2),
    )
    expect(r.event).toBe('result_dispute_claim_updated')
    expect(r.next.claims.guest).toEqual({ ...guestClaim, guestScore: 3, at: at(2) })
    expect(r.next.version).toBe(2)
    const replay = run(
      r.next,
      { type: 'claim', side: 'guest', claim: { ...guestClaim, guestScore: 3 } },
      at(3),
    )
    expect(replay.event).toBeNull()
    expect(replay.next).toBe(r.next)
  })

  test('settle: the clubs agreed', () => {
    const r = run(opened(), { type: 'settle', side: 'host' }, at(2))
    expect(r.event).toBe('result_dispute_settled')
    expect(r.next).toMatchObject({ status: 'settled', settledAt: at(2), version: 2 })
    expect(refusal(r.next, { type: 'settle', side: 'guest' }, at(3))).toBe('dispute_not_open')
    expect(refusal(r.next, decideResult, at(3))).toBe('dispute_not_open')
    expect(refusal(r.next, { type: 'claim', side: 'host', claim: hostClaim }, at(3))).toBe(
      'dispute_not_open',
    )
    expect(refusal(r.next, { type: 'appeal', side: 'host', reason: 'other' }, at(3))).toBe(
      'appeal_not_allowed',
    )
  })

  test('nothing to appeal or finalize yet', () => {
    expect(refusal(opened(), { type: 'appeal', side: 'host', reason: 'other' }, at(2))).toBe(
      'appeal_not_allowed',
    )
    const f = run(opened(), { type: 'finalize' }, at(1000))
    expect(f.event).toBeNull()
  })
})

describe('decisions', () => {
  test('round 1 opens the appeal window', () => {
    const r = run(opened(), decideResult, at(5))
    expect(r.event).toBe('result_dispute_decided')
    expect(r.next).toMatchObject({
      status: 'decided',
      decision: { ...RESULT, round: 1, reason: 'checkin_evidence', decidedAt: at(5) },
      appealClosesAt: at(5 + 72),
      version: 2,
    })
    expect(canAppeal(r.next, at(5 + 71))).toBe(true)
    expect(canAppeal(r.next, at(5 + 72))).toBe(false)
    expect(finalizationDue(r.next, at(5 + 71))).toBe(false)
    expect(finalizationDue(r.next, at(5 + 72))).toBe(true)
  })

  test('the window follows the config', () => {
    const r = decideDispute(opened(), decideVoid, at(5), { appealWindowHours: 1 })
    expect(r.ok && r.next.appealClosesAt).toEqual(at(6))
  })

  test('a replay of the same decision is a no-op; another decision is refused', () => {
    const d = run(opened(), decideResult, at(5)).next
    const replay = run(d, decideResult, at(6))
    expect(replay.event).toBeNull()
    expect(replay.next).toBe(d)
    expect(refusal(d, decideVoid, at(6))).toBe('dispute_already_decided')
    expect(refusal(d, { ...decideResult, reason: 'event_evidence' }, at(6))).toBe(
      'dispute_already_decided',
    )
  })

  test('reason codes must fit the verdict; scores must be valid', () => {
    expect(
      refusal(opened(), { type: 'decide', verdict: RESULT, reason: 'misconduct' }, at(5)),
    ).toBe('decision_reason_not_allowed')
    expect(
      refusal(opened(), { type: 'decide', verdict: VOID, reason: 'checkin_evidence' }, at(5)),
    ).toBe('decision_reason_not_allowed')
    expect(
      refusal(
        opened(),
        { type: 'decide', verdict: { ...RESULT, guestScore: null }, reason: 'other' },
        at(5),
      ),
    ).toBe('decision_reason_not_allowed')
    expect(refusal(opened(), { type: 'decide', verdict: VOID, reason: 'other' }, at(5))).toBeNull()
  })

  test('clubs cannot claim or settle under review', () => {
    const d = run(opened(), decideResult, at(5)).next
    expect(refusal(d, { type: 'settle', side: 'guest' }, at(6))).toBe('result_under_review')
    expect(refusal(d, { type: 'claim', side: 'guest', claim: hostClaim }, at(6))).toBe(
      'result_under_review',
    )
  })
})

describe('appeals', () => {
  const decided = () => run(opened(), decideResult, at(5)).next

  test('one appeal, by either side, inside the window', () => {
    const a = run(decided(), { type: 'appeal', side: 'guest', reason: 'new_evidence' }, at(10))
    expect(a.event).toBe('result_dispute_appealed')
    expect(a.next).toMatchObject({
      status: 'appealed',
      appeal: { side: 'guest', reason: 'new_evidence', at: at(10) },
      version: 3,
    })
    // The same side again: a replay. The other side: refused.
    expect(run(a.next, { type: 'appeal', side: 'guest', reason: 'other' }, at(11)).event).toBeNull()
    expect(refusal(a.next, { type: 'appeal', side: 'host', reason: 'other' }, at(11))).toBe(
      'appeal_not_allowed',
    )
    // Under appeal: no club changes, no finalization.
    expect(refusal(a.next, { type: 'settle', side: 'host' }, at(11))).toBe('result_under_review')
    expect(finalizationDue(a.next, at(1000))).toBe(false)
  })

  test('too late', () => {
    expect(refusal(decided(), { type: 'appeal', side: 'host', reason: 'other' }, at(5 + 72))).toBe(
      'appeal_window_closed',
    )
    const final = run(decided(), { type: 'finalize' }, at(5 + 72)).next
    expect(refusal(final, { type: 'appeal', side: 'host', reason: 'other' }, at(5 + 73))).toBe(
      'appeal_window_closed',
    )
  })

  test('round 2 is final at once and cannot be appealed', () => {
    const a = run(
      decided(),
      { type: 'appeal', side: 'host', reason: 'decision_error' },
      at(10),
    ).next
    const d2 = run(a, decideVoid, at(20))
    expect(d2.next).toMatchObject({
      status: 'decided',
      decision: { verdict: 'void', round: 2, reason: 'conflicting_evidence' },
      appealClosesAt: null,
    })
    expect(canAppeal(d2.next, at(20))).toBe(false)
    expect(finalizationDue(d2.next, at(20))).toBe(true)
    expect(refusal(d2.next, { type: 'appeal', side: 'guest', reason: 'other' }, at(20))).toBe(
      'appeal_not_allowed',
    )
    const f = run(d2.next, { type: 'finalize' }, at(20))
    expect(f.event).toBe('result_dispute_finalized')
    expect(f.next).toMatchObject({ status: 'final', finalizedAt: at(20), appealClosesAt: null })
    // A replayed round-2 decision answers the final state; a different one is refused.
    expect(run(f.next, decideVoid, at(21)).event).toBeNull()
    expect(refusal(f.next, decideResult, at(21))).toBe('dispute_not_open')
    expect(refusal(f.next, { type: 'appeal', side: 'host', reason: 'other' }, at(21))).toBe(
      'appeal_not_allowed',
    )
  })
})

describe('finalize', () => {
  test('idempotent', () => {
    const d = run(opened(), decideResult, at(5)).next
    const f = run(d, { type: 'finalize' }, at(100))
    expect(f.event).toBe('result_dispute_finalized')
    expect(run(f.next, { type: 'finalize' }, at(200)).event).toBeNull()
    expect(finalizationDue(f.next, at(200))).toBe(false)
  })
})

describe('event params and the fold', () => {
  test('unknown events have no params; non-dispute codes are ignored by the fold', () => {
    expect(disputeEventParams('match_acceptance_closed', opened(), null)).toEqual({})
    expect(foldResultDispute([])).toBeNull()
    expect(
      foldResultDispute([{ code: 'result_dispute_settled', at: at(0), params: { side: 'host' } }]),
    ).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Properties

const side = fc.constantFrom('host' as const, 'guest' as const)
const score = fc.option(fc.integer({ min: 0, max: 99 }), { nil: null })
const verdict: fc.Arbitrary<DisputeVerdict> = fc.oneof(
  fc.constant(VOID),
  fc
    .tuple(
      fc.constantFrom('played', 'no_show_host', 'no_show_guest') as fc.Arbitrary<'played'>,
      score,
      score,
    )
    .map(([outcome, h, g]) => ({
      verdict: 'result' as const,
      outcome,
      hostScore: h,
      guestScore: g,
    })),
)
const decisionReason = fc.constantFrom(
  'checkin_evidence',
  'event_evidence',
  'party_admission',
  'claims_agree_on_outcome',
  'insufficient_evidence',
  'conflicting_evidence',
  'misconduct',
  'other',
) as fc.Arbitrary<'other'>
const command: fc.Arbitrary<DisputeCommand> = fc.oneof(
  fc
    .tuple(
      side,
      fc.constantFrom('played', 'no_show_host', 'no_show_guest') as fc.Arbitrary<'played'>,
      score,
      score,
    )
    .map(([s, outcome, h, g]) => ({
      type: 'claim' as const,
      side: s,
      claim: { outcome, hostScore: h, guestScore: g },
    })),
  side.map((s) => ({ type: 'settle' as const, side: s })),
  fc
    .tuple(verdict, decisionReason)
    .map(([v, reason]) => ({ type: 'decide' as const, verdict: v, reason })),
  fc
    .tuple(
      side,
      fc.constantFrom(
        'new_evidence',
        'decision_error',
        'procedural_error',
        'other',
      ) as fc.Arbitrary<'other'>,
    )
    .map(([s, reason]) => ({ type: 'appeal' as const, side: s, reason })),
  fc.constant({ type: 'finalize' as const }),
)
/** Commands with strictly increasing times (hours after opening). */
const script = fc.array(fc.tuple(command, fc.integer({ min: 0, max: 100 })), { maxLength: 25 })

function play(steps: ReadonlyArray<[DisputeCommand, number]>) {
  let s = opened()
  let now = at(1)
  const log: DisputeLogEntry[] = [
    {
      code: 'result_dispute_opened',
      at: now,
      params: disputeEventParams('result_dispute_opened', s, null),
    },
  ]
  const trace: Array<{
    before: ResultDisputeState
    cmd: DisputeCommand
    now: Date
    event: string | null
    ok: boolean
  }> = []
  for (const [cmd, dh] of steps) {
    now = new Date(now.getTime() + dh * H + 1000)
    const r = decideDispute(s, cmd, now)
    trace.push({ before: s, cmd, now, event: r.ok ? r.event : null, ok: r.ok })
    if (!r.ok) continue
    if (r.event)
      log.push({ code: r.event, at: now, params: disputeEventParams(r.event, r.next, cmd) })
    // A round-2 decision is persisted only together with its finalization (DB CHECK and
    // repository): apply finalize at once, like decideResultDispute does.
    s = r.next
    if (
      r.event === 'result_dispute_decided' &&
      finalizationDue(s, now) &&
      s.decision?.round === 2
    ) {
      const f = decideDispute(s, { type: 'finalize' }, now)
      if (f.ok && f.event) {
        log.push({ code: f.event, at: now, params: disputeEventParams(f.event, f.next, null) })
        s = f.next
      }
    }
  }
  return { s, log, trace }
}

describe('properties', () => {
  test('the fold of the emitted events equals the state (the projection is rebuildable)', () => {
    fc.assert(
      fc.property(script, (steps) => {
        const { s, log } = play(steps)
        expect(foldResultDispute(log)).toEqual(s)
      }),
      { numRuns: 400 },
    )
  })

  test('version counts events; refusals and replays change nothing', () => {
    fc.assert(
      fc.property(script, (steps) => {
        const { s, log } = play(steps)
        expect(s.version).toBe(log.length)
        let st = opened()
        for (const [cmd, dh] of steps) {
          const now = new Date(st.openedAt.getTime() + dh * H)
          const r = decideDispute(st, cmd, now)
          if (!r.ok || !r.event) {
            if (r.ok) expect(r.next).toBe(st)
            continue
          }
          expect(r.next.version).toBe(st.version + 1)
          st = r.next
        }
      }),
      { numRuns: 300 },
    )
  })

  test('applying a successful command twice: the second is a replay or a refusal, never a second event', () => {
    fc.assert(
      fc.property(script, (steps) => {
        for (const t of play(steps).trace) {
          if (!t.ok || !t.event || t.cmd.type === 'finalize') continue
          const once = decideDispute(t.before, t.cmd, t.now)
          if (!once.ok) continue
          const twice = decideDispute(once.next, t.cmd, t.now)
          if (twice.ok) {
            // Only the settle → (refused) and claim/decide/appeal → replay paths exist.
            expect(twice.event).toBeNull()
          } else {
            expect(t.cmd.type).toBe('settle')
          }
        }
      }),
      { numRuns: 300 },
    )
  })

  test('state invariants (mirror the database CHECKs)', () => {
    fc.assert(
      fc.property(script, (steps) => {
        const { s } = play(steps)
        expect(s.claims.host).not.toBeNull()
        expect(s.claims.guest).not.toBeNull()
        switch (s.status) {
          case 'open':
            expect(s.decision).toBeNull()
            expect(s.appeal).toBeNull()
            break
          case 'settled':
            expect(s.settledAt).not.toBeNull()
            expect(s.decision).toBeNull()
            break
          case 'decided':
            // Round 2 never rests in `decided` (it finalizes in the same transaction).
            expect(s.decision?.round).toBe(1)
            expect(s.appealClosesAt).not.toBeNull()
            expect(s.appeal).toBeNull()
            break
          case 'appealed':
            expect(s.decision?.round).toBe(1)
            expect(s.appeal).not.toBeNull()
            expect(s.appealClosesAt).not.toBeNull()
            break
          case 'final':
            expect(s.decision).not.toBeNull()
            expect(s.finalizedAt).not.toBeNull()
            expect(s.appealClosesAt).toBeNull()
            expect(s.decision!.round === 2).toBe(s.appeal !== null)
            break
        }
        if (s.decision) expect(isValidVerdict(s.decision)).toBe(true)
      }),
      { numRuns: 400 },
    )
  })
})
