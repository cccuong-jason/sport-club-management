const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Vietnam has one time zone and no summer time. */
const VN = 7 * HOUR
const dayOf = (ms: number) => Math.floor((ms + VN) / DAY)

/** A message key under `Home.until` and its count. */
export type Until = {
  key: 'days' | 'tomorrow' | 'nearHours' | 'overHours' | 'hours' | 'minutes'
  count: number
}

/**
 * How long until `to`, rounded as people say it: calendar days, then "tomorrow", then hours ("just over
 * 9", "almost 10"), then minutes. Under a day it is always hours, also past midnight.
 */
export function untilOf(to: number, now: number): Until {
  const left = to - now
  if (left >= DAY) {
    const days = dayOf(to) - dayOf(now)
    return days === 1 ? { key: 'tomorrow', count: 1 } : { key: 'days', count: days }
  }
  const minutes = Math.max(1, Math.ceil(left / MINUTE))
  if (minutes < 60) return { key: 'minutes', count: minutes }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  // Five minutes either side is the hour itself.
  if (rest <= 5) return { key: 'hours', count: hours }
  if (rest >= 55) return { key: 'hours', count: hours + 1 }
  return rest < 30 ? { key: 'overHours', count: hours } : { key: 'nearHours', count: hours + 1 }
}
