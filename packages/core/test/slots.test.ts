import { describe, expect, it } from 'vitest'
import { slotState, slotsLeft, type SlotFacts } from '../src/matches/domain/slots'

const post = (p: Partial<SlotFacts>): SlotFacts => ({
  status: 'open',
  format: 'open_session',
  capacity: 10,
  slotsFilled: 0,
  waitlist: false,
  ...p,
})

describe('slotState', () => {
  it('an open team match waits for a team: always open', () => {
    expect(slotState(post({ format: 'team_match', capacity: null }))).toBe('open')
  })

  it('counts places for the other formats', () => {
    expect(slotState(post({ slotsFilled: 7 }))).toBe('open')
    expect(slotState(post({ slotsFilled: 8 }))).toBe('almost_full')
    expect(slotState(post({ slotsFilled: 9 }))).toBe('almost_full')
    expect(slotState(post({ slotsFilled: 10 }))).toBe('full')
    expect(slotState(post({ slotsFilled: 10, waitlist: true }))).toBe('waitlist')
  })

  it('small posts are open or full, never almost full', () => {
    expect(slotState(post({ format: 'singles', capacity: 2, slotsFilled: 1 }))).toBe('open')
    expect(slotState(post({ format: 'doubles', capacity: 4, slotsFilled: 3 }))).toBe('open')
    expect(slotState(post({ format: 'doubles', capacity: 4, slotsFilled: 4 }))).toBe('full')
    expect(slotState(post({ format: 'open_session', capacity: 5, slotsFilled: 4 }))).toBe(
      'almost_full',
    )
  })

  it('a post that takes nobody any more is locked or cancelled', () => {
    expect(slotState(post({ status: 'confirmed' }))).toBe('locked')
    expect(slotState(post({ status: 'pending_deposit', format: 'team_match' }))).toBe('locked')
    expect(slotState(post({ status: 'played' }))).toBe('locked')
    expect(slotState(post({ status: 'cancelled_by_host' }))).toBe('cancelled')
    expect(slotState(post({ status: 'expired' }))).toBe('cancelled')
  })

  it('slotsLeft never goes below zero', () => {
    expect(slotsLeft({ capacity: null, slotsFilled: 0 })).toBeNull()
    expect(slotsLeft({ capacity: 10, slotsFilled: 7 })).toBe(3)
    expect(slotsLeft({ capacity: 4, slotsFilled: 4 })).toBe(0)
  })
})
