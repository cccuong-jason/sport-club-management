/*
 * Local time rules in Asia/Ho_Chi_Minh. Times are stored in UTC; quiet hours
 * and "tonight" are local. Vietnam has used UTC+07:00 all year since 1975 (no
 * daylight saving), so a fixed offset is exact and needs no tz database.
 */

export const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh'
export const VN_OFFSET_MINUTES = 7 * 60

const MINUTE_MS = 60_000
const DAY_MINUTES = 24 * 60

/** Minutes after local midnight (0..1439) at an instant. */
export function localMinuteOfDay(at: Date): number {
  const utcMinutes = Math.floor(at.getTime() / MINUTE_MS)
  return (((utcMinutes + VN_OFFSET_MINUTES) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
}

/** "HH:mm" -> minutes after midnight. Throws on anything else. */
export function parseLocalTime(s: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s)
  if (!m) throw new RangeError(`Invalid local time: ${s}`)
  return Number(m[1]) * 60 + Number(m[2])
}

export function formatLocalTime(minute: number): string {
  if (!Number.isInteger(minute) || minute < 0 || minute >= DAY_MINUTES) {
    throw new RangeError(`Invalid minute of day: ${minute}`)
  }
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

/** [start, end) in local minutes. start > end wraps past midnight (22:00-07:00). */
export type QuietWindow = { startMinute: number; endMinute: number }

export function isValidQuietWindow(w: QuietWindow): boolean {
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n < DAY_MINUTES
  return ok(w.startMinute) && ok(w.endMinute) && w.startMinute !== w.endMinute
}

/** Start inclusive, end exclusive. */
export function inQuietHours(at: Date, w: QuietWindow): boolean {
  const m = localMinuteOfDay(at)
  return w.startMinute < w.endMinute
    ? m >= w.startMinute && m < w.endMinute
    : m >= w.startMinute || m < w.endMinute
}

/**
 * When an interrupting message may go out: `at` itself outside quiet hours,
 * otherwise the first instant of the window's end (local), which is always
 * later than `at` and less than 24 hours away.
 */
export function releaseAfterQuietHours(at: Date, w: QuietWindow | null): Date {
  if (!w || !inQuietHours(at, w)) return at
  const m = localMinuteOfDay(at)
  const minutesToEnd = (w.endMinute - m + DAY_MINUTES) % DAY_MINUTES
  const startOfMinute = at.getTime() - (((at.getTime() % MINUTE_MS) + MINUTE_MS) % MINUTE_MS)
  return new Date(startOfMinute + minutesToEnd * MINUTE_MS)
}
