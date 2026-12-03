import type { OpeningHoursValue } from '@scm/contract'

const DAY_MIN = 24 * 60
const WEEK_MIN = 7 * DAY_MIN

type Interval = [number, number]

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Merge overlapping intervals (sorted output). */
function merge(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0])
  const out: Interval[] = []
  for (const [s, e] of sorted) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

/**
 * Opening hours as merged minute intervals over one week (Sunday 00:00 = 0).
 * A close at or before the open time runs past midnight; equal times mean 24 hours.
 * Overnight spans that run past Saturday wrap to Sunday.
 */
export function weeklyIntervals(hours: OpeningHoursValue): Interval[] {
  const out: Interval[] = []
  for (const rule of hours) {
    const open = minutesOf(rule.open)
    let close = minutesOf(rule.close)
    if (close <= open) close += DAY_MIN
    for (const day of new Set(rule.days)) {
      const start = day * DAY_MIN + open
      const end = day * DAY_MIN + close
      if (end <= WEEK_MIN) out.push([start, end])
      else out.push([start, WEEK_MIN], [0, end - WEEK_MIN])
    }
  }
  return merge(out)
}

function total(intervals: Interval[]) {
  return intervals.reduce((n, [s, e]) => n + (e - s), 0)
}

function intersect(a: Interval[], b: Interval[]): number {
  let i = 0
  let j = 0
  let n = 0
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i]![0], b[j]![0])
    const e = Math.min(a[i]![1], b[j]![1])
    if (e > s) n += e - s
    if (a[i]![1] < b[j]![1]) i++
    else j++
  }
  return n
}

/** Share of the week where both schedules agree on "open" (intersection over union, 0..1). */
export function hoursOverlap(a: OpeningHoursValue, b: OpeningHoursValue): number {
  const ia = weeklyIntervals(a)
  const ib = weeklyIntervals(b)
  const inter = intersect(ia, ib)
  const union = total(ia) + total(ib) - inter
  return union === 0 ? 1 : inter / union
}
