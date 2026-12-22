import { describe, expect, it } from 'vitest'
import { expectedOutcome, outcomeOfCode, undoIsFree } from '@/components/games/quick-join'

const now = new Date('2026-12-22T10:00:00Z')

describe('quick join (ADR 0053)', () => {
  it('expects a place, a waitlist place or a request', () => {
    expect(expectedOutcome({ joinMode: 'instant', placesLeft: 3 })).toBe('confirmed')
    expect(expectedOutcome({ joinMode: 'instant', placesLeft: 0 })).toBe('waitlisted')
    expect(expectedOutcome({ joinMode: 'request', placesLeft: 3 })).toBe('requested')
    expect(expectedOutcome({ joinMode: 'request', placesLeft: 0 })).toBe('requested')
  })

  it('reads the outcome core gave from the result code', () => {
    expect(outcomeOfCode('gamesJoined')).toBe('confirmed')
    expect(outcomeOfCode('gamesJoinedWaitlist')).toBe('waitlisted')
    expect(outcomeOfCode('gamesRequested')).toBe('requested')
  })

  it('undo of a held place is free only before the leave cut-off', () => {
    expect(undoIsFree('confirmed', '2026-12-22T12:00:00Z', now)).toBe(true)
    expect(undoIsFree('confirmed', '2026-12-22T10:00:00Z', now)).toBe(false)
    expect(undoIsFree('confirmed', '2026-12-22T09:00:00Z', now)).toBe(false)
  })

  it('undo of a waitlist place or a request is always free', () => {
    expect(undoIsFree('waitlisted', '2026-12-22T09:00:00Z', now)).toBe(true)
    expect(undoIsFree('requested', '2026-12-22T09:00:00Z', now)).toBe(true)
  })
})
