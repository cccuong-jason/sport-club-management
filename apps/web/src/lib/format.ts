// Money lives in its own module so client code that only shows amounts stays small.
export { formatVnd } from './money'

const TZ = 'Asia/Ho_Chi_Minh'

/** Maps an app locale (next-intl `useLocale()` / `getLocale()`) to an Intl locale. */
export function intlLocale(locale: string): string {
  return locale === 'en' ? 'en-GB' : 'vi-VN'
}

/** vi: "T7, 14/12/2026"; en: "Sat, 14/12/2026". Always Vietnam time. */
export function formatDate(
  d: Date | string,
  locale: string,
  opts: { weekday?: boolean } = {},
): string {
  const date = typeof d === 'string' ? new Date(d) : d
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    weekday: opts.weekday ? 'short' : undefined,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

/** Day and month only, "14/12" in every locale (vi-VN alone would give "14-12"). */
export function formatDayMonth(d: Date | string, locale: string): string {
  const date = typeof d === 'string' ? new Date(d) : d
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
  }).formatToParts(date)
  const part = (type: 'day' | 'month') => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('day')}/${part('month')}`
}

export function formatDateTime(d: Date | string, locale: string): string {
  const date = typeof d === 'string' ? new Date(d) : d
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/** "2 hours ago" in the given locale. */
export function formatRelative(d: Date | string, locale: string, now = new Date()): string {
  const date = typeof d === 'string' ? new Date(d) : d
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(locale === 'en' ? 'en' : 'vi', { numeric: 'auto' })
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]
  for (const [unit, s] of steps) {
    if (Math.abs(seconds) >= s) return rtf.format(Math.round(seconds / s), unit)
  }
  return rtf.format(seconds, 'second')
}

/** Sports a club can have; labels are `Sports.<id>` in the messages files. */
export const SPORTS = [
  'football',
  'futsal',
  'basketball',
  'volleyball',
  'badminton',
  'tennis',
  'pickleball',
  'other',
] as const
export type Sport = (typeof SPORTS)[number]

export function isSport(s: string): s is Sport {
  return (SPORTS as readonly string[]).includes(s)
}
