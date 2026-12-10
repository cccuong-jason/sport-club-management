import { describe, expect, test } from 'vitest'
import {
  disputeColumns,
  toDisputeState,
  type DisputeRow,
} from '../src/matches/repository/result-dispute-store'
import type { ResultDisputeState } from '../src/matches/domain/result-dispute'

/* The projection row <-> the pure state (ADR 0041): a lossless round trip. */

const T = new Date('2027-06-01T12:00:00Z')
const row = (s: ResultDisputeState): DisputeRow => ({
  id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  matchId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
  hostClubId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d',
  guestClubId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e',
  createdAt: T,
  updatedAt: T,
  ...disputeColumns(s),
})

const base: ResultDisputeState = {
  status: 'open',
  openedAt: T,
  claims: {
    host: { outcome: 'played', hostScore: 1, guestScore: 0, at: T },
    guest: null,
  },
  decision: null,
  appealClosesAt: null,
  appeal: null,
  settledAt: null,
  finalizedAt: null,
  version: 1,
}

describe('result dispute rows', () => {
  test('an open dispute with one claim', () => {
    const r = row(base)
    expect(r).toMatchObject({ guestClaimOutcome: null, guestClaimedAt: null, decisionRound: null })
    expect(toDisputeState(r)).toEqual(base)
  })

  test('a round-1 result decision under appeal', () => {
    const s: ResultDisputeState = {
      ...base,
      status: 'appealed',
      claims: {
        host: base.claims.host,
        guest: { outcome: 'no_show_host', hostScore: null, guestScore: null, at: T },
      },
      decision: {
        verdict: 'result',
        outcome: 'played',
        hostScore: 1,
        guestScore: 0,
        round: 1,
        reason: 'checkin_evidence',
        decidedAt: T,
      },
      appealClosesAt: T,
      appeal: { side: 'guest', reason: 'new_evidence', at: T },
      version: 3,
    }
    expect(toDisputeState(row(s))).toEqual(s)
  })

  test('a final round-2 void', () => {
    const s: ResultDisputeState = {
      ...base,
      status: 'final',
      decision: { verdict: 'void', round: 2, reason: 'misconduct', decidedAt: T },
      appeal: { side: 'host', reason: 'other', at: T },
      finalizedAt: T,
      version: 5,
    }
    const r = row(s)
    expect(r).toMatchObject({
      decisionVerdict: 'void',
      decisionOutcome: null,
      decisionHostScore: null,
    })
    expect(toDisputeState(r)).toEqual(s)
  })

  test('a half-written decision or appeal reads as none', () => {
    const r = { ...row(base), decisionRound: 1, decisionVerdict: null, appealedBy: 'host' as const }
    const s = toDisputeState(r)
    expect(s.decision).toBeNull()
    expect(s.appeal).toBeNull()
  })
})
