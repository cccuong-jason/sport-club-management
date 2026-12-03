/*
 * Local time rules. Instants are stored and carried in UTC; "open at 19:00" and price
 * slots are local to Vietnam, so they are reasoned about in Asia/Ho_Chi_Minh.
 */

export const DISCOVERY_TZ = 'Asia/Ho_Chi_Minh'
export const DAY_MIN = 24 * 60
export const WEEK_MIN = 7 * DAY_MIN

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DISCOVERY_TZ,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Minute of the local week (Sunday 00:00 = 0 ... Saturday 23:59 = 10079) of an instant. */
export function minuteOfWeek(at: Date, timeZone: string = DISCOVERY_TZ): number {
  if (Number.isNaN(at.getTime())) throw new RangeError('Invalid date')
  const f =
    timeZone === DISCOVERY_TZ
      ? formatter
      : new Intl.DateTimeFormat('en-US', {
          timeZone,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
  let day = 0
  let hour = 0
  let minute = 0
  for (const p of f.formatToParts(at)) {
    if (p.type === 'weekday') day = WEEKDAY[p.value] ?? 0
    else if (p.type === 'hour') hour = Number(p.value)
    else if (p.type === 'minute') minute = Number(p.value)
  }
  return day * DAY_MIN + hour * 60 + minute
}
