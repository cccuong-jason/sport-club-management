import { describe, expect, it } from 'vitest'
import { ALMOST_IN_HOURS, GAME_TIMES, MAI_GAMES, inHours, vnDay, vnHour } from '../e2e/seed-times'
import { partOfWeek, shiftDay, vnDayKey } from '@/lib/week'

const HOUR = 3_600_000
// A whole Vietnam day, over the end of a year: 31 Dec 2026, 00:00 to 23:30.
const START = Date.parse('2026-12-31T00:00:00+07:00')
const NOWS = Array.from({ length: 48 }, (_, i) => START + (i * HOUR) / 2)
const at = (now: number, key: keyof typeof GAME_TIMES) => {
  const [days, hour] = GAME_TIMES[key]
  return vnHour(now, days, hour)
}

describe('the times of the e2e seed, at every half hour of a day', () => {
  it('count days in Vietnam', () => {
    for (const now of NOWS)
      for (const days of [-10, 0, 1, 9]) {
        const start = vnHour(now, days, 19)
        expect(vnDayKey(start)).toBe(shiftDay('2026-12-31', days))
        expect(vnDay(now, days)).toBe(shiftDay('2026-12-31', days))
        expect(start.toISOString().slice(11, 16)).toBe('12:00')
      }
  })

  it("give each of the player's games a day of its own", () => {
    for (const now of NOWS) {
      const starts = [inHours(now, ALMOST_IN_HOURS), ...MAI_GAMES.map((key) => at(now, key))]
      expect(new Set(starts.map(vnDayKey)).size, new Date(now).toISOString()).toBe(starts.length)
    }
  })

  it("leave the last evening of the admin's week free", () => {
    for (const now of NOWS) {
      const start = at(now, 'request')
      expect(vnDayKey(start)).toBe(shiftDay('2026-12-31', 6))
      expect(partOfWeek(start)).not.toBe('evening')
    }
  })

  it('keep every game at least a day away, but the one that is close', () => {
    for (const now of NOWS) {
      for (const key of Object.keys(GAME_TIMES) as (keyof typeof GAME_TIMES)[])
        expect(at(now, key).getTime() - now, key).toBeGreaterThan(24 * HOUR)
      const close = inHours(now, ALMOST_IN_HOURS).getTime() - now
      expect(close).toBeLessThan(24 * HOUR)
    }
  })
})
