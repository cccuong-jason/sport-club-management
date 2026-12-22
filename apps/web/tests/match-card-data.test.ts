import { describe, expect, it } from 'vitest'
import { timeLeft } from '@/components/match/data'

describe('card v3 status', () => {
  it('counts the time left before a post closes, to the minute, rounding up', () => {
    const now = new Date('2026-12-22T10:00:00Z')
    expect(timeLeft(new Date('2026-12-22T11:20:00Z'), now)).toEqual({ hours: 1, minutes: 20 })
    expect(timeLeft(new Date('2026-12-22T10:44:01Z'), now)).toEqual({ hours: 0, minutes: 45 })
    expect(timeLeft(new Date('2026-12-22T12:00:00Z'), now)).toEqual({ hours: 2, minutes: 0 })
    expect(timeLeft(now, now)).toBeNull()
  })
})
