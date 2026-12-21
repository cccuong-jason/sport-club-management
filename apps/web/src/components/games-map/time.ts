import { intlLocale } from '@/lib/format'
import { vnDayKey } from '@/lib/games-map'

const TZ = 'Asia/Ho_Chi_Minh'
/** From this Vietnam hour a same-day game reads as "tonight". */
const EVENING_HOUR = 17
const DAY_MS = 86_400_000

export type WhenKey = 'today' | 'tonight' | 'tomorrow'

/** "18:00", 24h, Vietnam time. */
export function kickoffTime(startsAt: string | Date, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(startsAt))
}

/** Today / tonight / tomorrow in Vietnam days, else null (then show the date). */
export function whenKey(startsAt: string | Date, now: Date): WhenKey | null {
  const start = new Date(startsAt)
  const days = (Date.parse(vnDayKey(start)) - Date.parse(vnDayKey(now))) / DAY_MS
  if (days === 0) {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(
        start,
      ),
    )
    return hour >= EVENING_HOUR ? 'tonight' : 'today'
  }
  return days === 1 ? 'tomorrow' : null
}

/** "T7, 27/12" (vi) or "Sat, 27/12" (en). */
export function weekdayDate(d: string | Date, locale: string): string {
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).formatToParts(new Date(d))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')}, ${part('day')}/${part('month')}`
}

export function kickoffParts(startsAt: string, now: Date, locale: string) {
  return { time: kickoffTime(startsAt, locale), when: whenKey(startsAt, now) }
}
