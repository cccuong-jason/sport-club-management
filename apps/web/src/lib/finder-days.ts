import { DISCOVERY_LIMITS } from '@scm/contract'
import { dateStrip } from './games-map'

/* Apart from `finder.ts`, which the landing's client loads: only the server counts the days. */

/** Today and the thirty days after it, as far ahead as discovery looks. */
export const PICK_DAYS = DISCOVERY_LIMITS.matchMaxWindowDays + 1

/** The days a visitor can pick, today first. There is always a whole weekend among them. */
export const finderDays = (now: Date): string[] => dateStrip(now, PICK_DAYS)
