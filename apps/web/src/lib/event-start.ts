import { vnDayKey } from './week'

/**
 * When a club event starts. Its `startsAt` holds the day only (07:00 in Vietnam); the hour is in
 * `startTime`. Without one it counts until the day is over.
 */
export function eventStart(e: { startsAt: Date; startTime: string | null }): Date {
  const time = /^\d\d:\d\d/.exec(e.startTime ?? '')?.[0] ?? '23:59'
  return new Date(`${vnDayKey(e.startsAt)}T${time}:00+07:00`)
}
