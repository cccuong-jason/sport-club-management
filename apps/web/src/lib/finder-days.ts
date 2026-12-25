import { isWeekend } from './finder'
import { dateStrip } from './games-map'

/* Apart from `finder.ts`, which the landing's client loads: only the server counts the days. */

/**
 * The days a visitor picks from: a week, today first. On a Sunday it ends with the next one, so
 * there is always a whole weekend to pick.
 */
export const finderDays = (now: Date): string[] => {
  const days = dateStrip(now, 8)
  return isWeekend(days.slice(6)) ? days : days.slice(0, 7)
}
