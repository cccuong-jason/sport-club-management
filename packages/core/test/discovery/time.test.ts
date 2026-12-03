import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  containsMinute,
  DAY_MIN,
  minuteOfWeek,
  openingWeekIntervals,
  priceWeekIntervals,
  toMultirange,
  WEEK_MIN,
} from '../../src/discovery/domain'

describe('minuteOfWeek (Asia/Ho_Chi_Minh, UTC+7, no DST)', () => {
  test('exact instants around local midnight and the week boundary', () => {
    // 2026-12-05 is a Saturday. 17:00Z = Sunday 00:00 local.
    expect(minuteOfWeek(new Date('2026-12-05T16:59:00Z'))).toBe(6 * DAY_MIN + 23 * 60 + 59)
    expect(minuteOfWeek(new Date('2026-12-05T17:00:00Z'))).toBe(0)
    expect(minuteOfWeek(new Date('2026-12-05T17:00:59.999Z'))).toBe(0)
    expect(minuteOfWeek(new Date('2026-12-01T12:00:00Z'))).toBe(2 * DAY_MIN + 19 * 60) // Tuesday 19:00
    expect(minuteOfWeek(new Date('2026-12-06T00:30:00+07:00'))).toBe(30)
  })

  test('another time zone (UTC) through the same code path', () => {
    expect(minuteOfWeek(new Date('2026-12-06T00:00:00Z'), 'UTC')).toBe(0)
    expect(minuteOfWeek(new Date('2026-12-05T17:00:00Z'), 'UTC')).toBe(6 * DAY_MIN + 17 * 60)
  })

  test('invalid date throws', () => {
    expect(() => minuteOfWeek(new Date(Number.NaN))).toThrow(RangeError)
  })

  test('history: in 1970 Saigon was UTC+8 (the zone database, not a fixed offset)', () => {
    expect(minuteOfWeek(new Date('1970-01-03T16:00:00Z'))).toBe(0)
  })

  test('property: since 1976 always 0..10079 and exactly 7 hours ahead of UTC', () => {
    fc.assert(
      fc.property(fc.integer({ min: 200_000_000_000, max: 4_000_000_000_000 }), (ms) => {
        const d = new Date(ms)
        const m = minuteOfWeek(d)
        expect(m).toBeGreaterThanOrEqual(0)
        expect(m).toBeLessThan(WEEK_MIN)
        expect(m).toBe((minuteOfWeek(d, 'UTC') + 7 * 60) % WEEK_MIN)
      }),
    )
  })
})

describe('week intervals', () => {
  test('weekday, weekend and any day', () => {
    expect(priceWeekIntervals({ dayType: 'weekday', from: '17:00', to: '22:00' })).toHaveLength(5)
    expect(priceWeekIntervals({ dayType: 'weekend', from: '17:00', to: '22:00' })).toEqual([
      [1020, 1320],
      [6 * DAY_MIN + 1020, 6 * DAY_MIN + 1320],
    ])
    expect(priceWeekIntervals({ dayType: 'any', from: '00:00', to: '24:00' })).toEqual([
      [0, WEEK_MIN],
    ])
  })

  test('past midnight: Saturday night wraps to Sunday morning; equal times mean the whole day', () => {
    expect(priceWeekIntervals({ dayType: 'weekend', from: '18:00', to: '02:00' })).toEqual([
      [0, 120],
      [1080, DAY_MIN + 120],
      [6 * DAY_MIN + 1080, WEEK_MIN],
    ])
    expect(openingWeekIntervals([{ days: [3], open: '06:00', close: '06:00' }])).toEqual([
      [3 * DAY_MIN + 360, 4 * DAY_MIN + 360],
    ])
  })

  test('containsMinute is half-open', () => {
    const i: [number, number][] = [[10, 20]]
    expect(containsMinute(i, 9)).toBe(false)
    expect(containsMinute(i, 10)).toBe(true)
    expect(containsMinute(i, 19)).toBe(true)
    expect(containsMinute(i, 20)).toBe(false)
  })

  test('multirange literal and its guards', () => {
    expect(toMultirange([])).toBe('{}')
    expect(
      toMultirange([
        [0, 60],
        [120, 180],
      ]),
    ).toBe('{[0,60),[120,180)}')
    for (const bad of [[[-1, 5]], [[5, 5]], [[0, WEEK_MIN + 1]], [[0.5, 3]]] as [
      number,
      number,
    ][][]) {
      expect(() => toMultirange(bad)).toThrow(RangeError)
    }
  })

  test('property: a slot covers a minute iff the local clock is inside it on a matching day', () => {
    const clock = fc
      .integer({ min: 0, max: 47 })
      .map((h) => `${String(Math.floor(h / 2)).padStart(2, '0')}:${h % 2 ? '30' : '00'}`)
    fc.assert(
      fc.property(
        fc.constantFrom('weekday', 'weekend', 'any' as const),
        clock,
        clock,
        fc.integer({ min: 0, max: WEEK_MIN - 1 }),
        (dayType, from, to, minute) => {
          const i = priceWeekIntervals({ dayType, from, to })
          const day = Math.floor(minute / DAY_MIN)
          const t = minute % DAY_MIN
          const [fh, fm] = from.split(':').map(Number)
          const [th, tm] = to.split(':').map(Number)
          const f = fh! * 60 + fm!
          const e = th! * 60 + tm!
          const days =
            dayType === 'weekday'
              ? [1, 2, 3, 4, 5]
              : dayType === 'weekend'
                ? [0, 6]
                : [0, 1, 2, 3, 4, 5, 6]
          const prev = (day + 6) % 7
          const expected =
            e > f
              ? days.includes(day) && t >= f && t < e
              : (days.includes(day) && t >= f) || (days.includes(prev) && t < e)
          expect(containsMinute(i, minute)).toBe(expected)
        },
      ),
    )
  })
})
