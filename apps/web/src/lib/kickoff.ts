const TZ = 'Asia/Ho_Chi_Minh'
const HOUR = 3_600_000
/** From this Vietnam hour a same-day game reads as "tonight". */
const EVENING_HOUR = 17

/** Message key under `Games.countdown` and its count. */
export type Countdown = {
  key: 'hours' | 'today' | 'tonight' | 'tomorrow' | 'days'
  count: number
}

/** Days since the epoch of the Vietnam calendar date of `d`. */
function vnDay(d: Date): number {
  const ymd = d.toLocaleDateString('en-CA', { timeZone: TZ })
  return Math.round(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000)
}

function vnHour(d: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d),
  )
}

/**
 * How far off a kick-off is, in Vietnam days, from the server clock: "in 2 hours" under three
 * hours, then "tonight" / "today", "tomorrow", "in N days". Null once it has started.
 */
export function kickoffCountdown(startsAt: Date | string, now: Date): Countdown | null {
  const start = new Date(startsAt)
  const ms = start.getTime() - now.getTime()
  if (ms <= 0) return null
  if (ms < 3 * HOUR) return { key: 'hours', count: Math.max(1, Math.ceil(ms / HOUR)) }
  const days = vnDay(start) - vnDay(now)
  if (days <= 0) return { key: vnHour(start) >= EVENING_HOUR ? 'tonight' : 'today', count: 0 }
  if (days === 1) return { key: 'tomorrow', count: 1 }
  return { key: 'days', count: days }
}

/** Soon enough to say it in the foreground colour. */
export const isSoon = (c: Countdown) => c.key !== 'days'

/**
 * Tonight, today or tomorrow, in Vietnam days, for the kick-off block's caption; null on any
 * other day (the block names the date then).
 */
export function dayWord(
  startsAt: Date | string,
  now: Date,
): 'today' | 'tonight' | 'tomorrow' | null {
  const start = new Date(startsAt)
  const days = vnDay(start) - vnDay(now)
  if (days === 1) return 'tomorrow'
  return days === 0 ? (vnHour(start) >= EVENING_HOUR ? 'tonight' : 'today') : null
}
