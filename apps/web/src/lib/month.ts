import { dayStart, shiftDay, vnWeekday } from './week'

/*
 * The calendar's month: "YYYY-MM" keys and the whole weeks around them, as Vietnam calendar days.
 * Pure, so no server or browser time zone can move a day.
 */

/** A month key from the address, or null when it is not one. */
export const monthOf = (raw: string | undefined): string | null =>
  raw && /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null

/** A month key `delta` months away. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7)
}

/** The days of the month with the rest of their weeks, Monday first. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`
  const last = shiftDay(`${shiftMonth(month, 1)}-01`, -1)
  const from = shiftDay(first, 1 - vnWeekday(new Date(`${first}T00:00:00+07:00`)))
  const to = shiftDay(last, 7 - vnWeekday(new Date(`${last}T00:00:00+07:00`)))
  const days: string[] = []
  for (let d = from; d <= to; d = shiftDay(d, 1)) days.push(d)
  return days
}

/** Midnight in Vietnam where the month starts and where the next one does. */
export const monthBounds = (month: string): [from: Date, to: Date] => [
  dayStart(`${month}-01`),
  dayStart(`${shiftMonth(month, 1)}-01`),
]
