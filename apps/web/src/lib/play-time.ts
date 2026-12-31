/*
 * The time of a game as a person picks it: minutes of a day (0 to 1439) and a length, in quarters of an
 * hour. Pure: the dial, the typed fields and the tests share it.
 */

export const STEP = 15
export const DAY = 1440
const HALF_DAY = 720
export const SHORTEST = 30
/** As the contract's GAME_LIMITS.maxDurationHours; a test holds the two together. */
export const LONGEST = 360

export type PlayTime = { start: number; length: number }

type Lengths = { marks: readonly number[]; usual: number }
const LONG: Lengths = { marks: [60, 90, 120, 180], usual: 120 }
const SHORT: Lengths = { marks: [60, 90, 120], usual: 90 }

/** The lengths offered for a sport, and the one a new game starts with. Any other can still be chosen. */
const LENGTHS: Record<string, Lengths> = {
  football: SHORT,
  futsal: { marks: [60, 90, 120], usual: 60 },
  volleyball: SHORT,
  basketball: { marks: [45, 60, 90], usual: 60 },
  badminton: LONG,
  pickleball: { marks: [60, 90, 120, 180], usual: 90 },
  tennis: { marks: [60, 90, 120, 180], usual: 90 },
  table_tennis: { marks: [60, 90, 120], usual: 60 },
}
export const lengthsOf = (sport: string): Lengths => LENGTHS[sport] ?? SHORT

const wrap = (v: number, size: number) => ((v % size) + size) % size
export const wrapDay = (minutes: number) => wrap(minutes, DAY)
export const endOf = ({ start, length }: PlayTime) => wrapDay(start + length)
export const isAfternoon = (minutes: number) => minutes >= HALF_DAY
const snap = (minutes: number) => Math.round(minutes / STEP) * STEP
export const fitLength = (length: number) => Math.min(LONGEST, Math.max(SHORTEST, snap(length)))

/** "18:05", 24 hours. */
export function clock(minutes: number): string {
  const m = wrapDay(minutes)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** What people type: 18:30, 18h30, 18g30, 18.30, 1830, 18. Null when it is no time of a day. */
export function parseClock(raw: string): number | null {
  const m = /^(\d{1,2})(?:\s*[:.hg]\s*(\d{2})?|(\d{2}))?$/i.exec(raw.trim())
  if (!m) return null
  const [hours, minutes] = [Number(m[1]), Number(m[2] ?? m[3] ?? 0)]
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null
}

/** From one time to another, over midnight when it must; null when no game may be that long. */
export function lengthBetween(start: number, end: number): number | null {
  const length = wrapDay(end - start)
  return length >= SHORTEST && length <= LONGEST ? length : null
}

/** Where a time stands on the ring of twelve hours, in degrees from the top. */
export const angleOf = (minutes: number) => (wrap(minutes, HALF_DAY) / HALF_DAY) * 360

/** The time at an angle that is nearest to where the hand is now, so noon and midnight can be passed. */
const nearest = (angle: number, now: number) => {
  const at = snap((angle / 360) * HALF_DAY)
  return now + wrap(at - now + HALF_DAY / 2, HALF_DAY) - HALF_DAY / 2
}
export const turnStart = (t: PlayTime, angle: number): PlayTime => ({
  ...t,
  start: wrapDay(nearest(angle, t.start)),
})
export const turnEnd = (t: PlayTime, angle: number): PlayTime => ({
  ...t,
  length: fitLength(nearest(angle, t.start + t.length) - t.start),
})

/** "2/1/2027", "02-01-2027", "2.1.27" as a day key; null when there is no such day. */
export function parseDay(raw: string): string | null {
  const m = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4}|\d{2})$/.exec(raw.trim())
  if (!m) return null
  const year = Number(m[3]) + (m[3]!.length === 2 ? 2000 : 0)
  const at = new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[1])))
  const real = at.getUTCMonth() === Number(m[2]) - 1 && at.getUTCDate() === Number(m[1])
  return real ? at.toISOString().slice(0, 10) : null
}

/** "2027-01-02" as "02/01/2027", in both languages. */
export const writeDay = (key: string) => key.split('-').reverse().join('/')
