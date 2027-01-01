/*
 * Home's seven days (ADR 0051, 0062): Vietnam calendar days as "YYYY-MM-DD" keys and the
 * player's own items on each. Pure, so it is tested without a database.
 */

const TZ = 'Asia/Ho_Chi_Minh'
const DAY_MS = 86_400_000
export const WEEK_DAYS = 7

/** The Vietnam calendar day of an instant, "2026-12-26". */
export function vnDayKey(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: TZ })
}

/** A day key `delta` days away. */
export function shiftDay(key: string, delta: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10)
}

/** Midnight in Vietnam at the start of a day key. */
export const dayStart = (key: string): Date => new Date(`${key}T00:00:00+07:00`)

/** The seven days from today, each with the player's own items on it. */
export function buildWeek<Own extends { startsAt: Date }>(
  now: Date,
  own: readonly Own[],
): { key: string; own: Own[] }[] {
  const today = vnDayKey(now)
  return Array.from({ length: WEEK_DAYS }, (_, i) => {
    const key = shiftDay(today, i)
    return { key, own: own.filter((x) => vnDayKey(x.startsAt) === key) }
  })
}

/** The Vietnam weekday of an instant, Monday 1 to Sunday 7. */
export function vnWeekday(d: Date): number {
  return new Date(`${vnDayKey(d)}T00:00:00Z`).getUTCDay() || 7
}

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** The weekday's message key under `Calendar.weekdays`. */
export const weekdayKey = (d: Date) => WEEKDAYS[vnWeekday(d) - 1]!

/** Directions to a pitch in Google Maps, from its own coordinates; no player position in it. */
export function directionsUrl({ lat, lng }: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
}

const HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })

export const WEEK_PARTS = ['morning', 'afternoon', 'evening'] as const
export type WeekPart = (typeof WEEK_PARTS)[number]

/** The row of the week a start stands in: morning to 12:00, afternoon to 18:00, Vietnam time. */
export function partOfWeek(d: Date): WeekPart {
  const h = Number(HOUR.format(d))
  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'
}
