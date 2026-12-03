import type { OpeningHoursValue, PriceValue } from '@scm/contract'
import { weeklyIntervals } from '../../venue-truth/domain/hours'
import { WEEK_MIN } from './local-time'

/** Half-open [start, end) minute intervals of the week, sorted and merged. */
export type WeekIntervals = [number, number][]

const DAYS = {
  weekday: [1, 2, 3, 4, 5],
  weekend: [0, 6],
  any: [0, 1, 2, 3, 4, 5, 6],
} as const

/**
 * The week minutes a price slot applies to. A slot that ends at or before it starts runs
 * past midnight into the next day (Saturday night wraps to Sunday morning); equal times
 * mean the whole day.
 */
export function priceWeekIntervals(p: Pick<PriceValue, 'dayType' | 'from' | 'to'>): WeekIntervals {
  return weeklyIntervals([{ days: [...DAYS[p.dayType]], open: p.from, close: p.to }])
}

/** The week minutes a venue is open (same overnight rules). */
export function openingWeekIntervals(h: OpeningHoursValue): WeekIntervals {
  return weeklyIntervals(h)
}

export function containsMinute(intervals: WeekIntervals, minute: number): boolean {
  return intervals.some(([s, e]) => minute >= s && minute < e)
}

/** Postgres int4multirange literal, e.g. {[0,60),[120,180)}. */
export function toMultirange(intervals: WeekIntervals): string {
  for (const [s, e] of intervals) {
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e > WEEK_MIN || s >= e) {
      throw new RangeError(`Bad week interval [${s},${e})`)
    }
  }
  return `{${intervals.map(([s, e]) => `[${s},${e})`).join(',')}}`
}
