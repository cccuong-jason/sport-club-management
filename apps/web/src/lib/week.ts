/*
 * Home's seven days (ADR 0051, Home v5): Vietnam calendar days as "YYYY-MM-DD" keys, the
 * player's own items on each and the games they could join. Pure, so it is tested without a
 * database.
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

export type WeekDay<Own, Game> = {
  key: string
  own: Own[]
  games: Game[]
  /**
   * Games to join that day; null when the list was cut before this day was fully read, so no
   * number is claimed.
   */
  count: number | null
}

/**
 * The seven days from today. `games` is a bounded list, soonest first; when it is not complete,
 * the day it stops in and every day after it have no count.
 */
export function buildWeek<Own extends { startsAt: Date }, Game extends { startsAt: Date }>({
  now,
  own,
  games,
  complete,
}: {
  now: Date
  own: Own[]
  games: Game[]
  complete: boolean
}): WeekDay<Own, Game>[] {
  const today = vnDayKey(now)
  const last = games.at(-1)
  const cut = complete ? null : last ? vnDayKey(last.startsAt) : today
  return Array.from({ length: WEEK_DAYS }, (_, i) => {
    const key = shiftDay(today, i)
    const on = <X extends { startsAt: Date }>(xs: X[]) =>
      xs.filter((x) => vnDayKey(x.startsAt) === key)
    const dayGames = on(games)
    return {
      key,
      own: on(own),
      games: dayGames,
      count: cut !== null && key >= cut ? null : dayGames.length,
    }
  })
}

/** The Vietnam weekday of an instant, Monday 1 to Sunday 7. */
export function vnWeekday(d: Date): number {
  return new Date(`${vnDayKey(d)}T00:00:00Z`).getUTCDay() || 7
}

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** The weekday's message key under `Home.weekday`. */
export const weekdayKey = (d: Date) => WEEKDAYS[vnWeekday(d) - 1]!

/** Directions to a pitch in Google Maps, from its own coordinates; no player position in it. */
export function directionsUrl({ lat, lng }: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
}
