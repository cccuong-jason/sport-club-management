import vocabulary from '../../config/vocabulary.vi.json'
import { alternation, fold } from '../text'

const D = vocabulary.days

/** Day numbers: 0 = Sunday ... 6 = Saturday (contract convention). */
export type Day = 0 | 1 | 2 | 3 | 4 | 5 | 6
export const ALL_DAYS: Day[] = [0, 1, 2, 3, 4, 5, 6]
const WEEKDAYS: Day[] = [1, 2, 3, 4, 5]
const WEEKEND: Day[] = [6, 0]

const PREFIX = alternation(D.prefixes)
const NAMES = alternation(Object.keys(D.names))
const SUNDAY = alternation(D.sunday)
const SEP = alternation(D.rangeSeparators)

/**
 * A day token: a day prefix with a number 2..7 or a number word ("T2"), the
 * Sunday word or abbreviation ("CN"), or a bare number 2..7 right after a
 * range separator ("T2-6"). Words come from config/vocabulary.vi.json.
 */
const DAY = `(?:\\b(?:${PREFIX})\\s?([2-7]|${NAMES})\\b|\\b(${SUNDAY})\\b)`
const RANGE = new RegExp(`${DAY}\\s*(?:${SEP})\\s*(?:${DAY}|([2-7])\\b)`, 'g')
const SINGLE = new RegExp(DAY, 'g')

/** Day numbers count Monday as 2, so day number = N - 1; Sunday is 0. */
function dayOf(num: string | undefined, sunday: string | undefined): Day | null {
  if (sunday) return 0
  if (!num) return null
  const n = /^\d$/.test(num) ? Number(num) : (D.names as Record<string, number>)[num]
  if (!n || n < 2 || n > 7) return null
  return (n - 1) as Day
}

function span(from: Day, to: Day): Day[] {
  // Weeks are written Monday first: "T2 - CN" is Mon..Sun.
  const order: Day[] = [1, 2, 3, 4, 5, 6, 0]
  const a = order.indexOf(from)
  const b = order.indexOf(to)
  return a <= b ? order.slice(a, b + 1) : [...order.slice(a), ...order.slice(0, b + 1)]
}

/**
 * Parses the days in a phrase like "T2-T6", "T7, CN", or the words for
 * weekdays, weekend and every day. Returns sorted day numbers, or null when the phrase names none.
 */
export function parseDays(raw: string): Day[] | null {
  const s = fold(raw)
  const days = new Set<Day>()
  const has = (words: string[]) => new RegExp(`\\b(?:${alternation(words)})\\b`).test(s)
  if (has(D.everyDay)) ALL_DAYS.forEach((d) => days.add(d))
  if (has(D.weekdays)) WEEKDAYS.forEach((d) => days.add(d))
  if (has(D.weekend)) WEEKEND.forEach((d) => days.add(d))

  let rest = s
  for (const m of s.matchAll(RANGE)) {
    const from = dayOf(m[1], m[2])
    const to = dayOf(m[3] ?? m[5], m[4])
    if (from !== null && to !== null) span(from, to).forEach((d) => days.add(d))
    rest = rest.replace(m[0], ' ')
  }
  for (const m of rest.matchAll(SINGLE)) {
    const d = dayOf(m[1], m[2])
    if (d !== null) days.add(d)
  }
  return days.size ? [...days].sort((a, b) => a - b) : null
}

/** Classifies a set of days for a price row: weekday, weekend, or any. */
export function dayTypeOf(days: Day[] | null): 'weekday' | 'weekend' | 'any' {
  if (!days || days.length === 0 || days.length === 7) return 'any'
  if (days.every((d) => WEEKDAYS.includes(d))) return 'weekday'
  if (days.every((d) => WEEKEND.includes(d))) return 'weekend'
  return 'any'
}

/** Removes day tokens from already folded text. */
export function stripDays(folded: string): string {
  return folded.replace(RANGE, ' ').replace(SINGLE, ' ')
}
