// Money lives in its own module so client code that only shows amounts stays small.
export { formatVnd } from './money'
import en from '../messages/en.json'
import vi from '../messages/vi.json'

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
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    weekday: opts.weekday ? 'short' : undefined,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(d))
}

/** Day and month only, "14/12" in every locale (vi-VN alone would give "14-12"). */
export function formatDayMonth(d: Date | string, locale: string): string {
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
  }).formatToParts(new Date(d))
  const part = (type: 'day' | 'month') => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('day')}/${part('month')}`
}

/**
 * A time with its day, in words of the messages files: en "09:24 on 02/01". Read from the files
 * and not through next-intl, because pages, client parts and values of other messages all call it.
 * The spaces in it do not break, so it stays on one line in a narrow column.
 * Name the one message only: the bundler then leaves the rest of the files out.
 */
export function formatDateTime(d: Date | string, locale: string): string {
  return (locale === 'en' ? en.Dates.dateTime : vi.Dates.dateTime)
    .replace('{time}', formatTime(d, locale))
    .replace('{date}', formatDayMonth(d, locale))
}

/** "2 hours ago" in the given locale. */
export function formatRelative(d: Date | string, locale: string, now = new Date()): string {
  const seconds = Math.round((new Date(d).getTime() - now.getTime()) / 1000)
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

/** "19:00", Vietnam time. */
export function formatTime(d: Date | string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(d))
}

/** Short weekday, Vietnam time: vi "T7", en "Sat". */
export function formatWeekday(d: Date | string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: TZ, weekday: 'short' }).format(
    new Date(d),
  )
}

/** "Thu" in full, as a heading says it: the first letter is a capital in both languages. */
export function formatWeekdayName(d: Date | string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: TZ, weekday: 'long' }).format(
    new Date(d),
  )
}

/** The name to greet: Vietnamese names end with the given name ("Nguyen Van Nam" is Nam). */
export { givenName } from '@scm/core/visitor'

/** "Saturday, 26 December 2026", for screen readers. */
export function formatFullDate(d: Date | string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: TZ, dateStyle: 'full' }).format(
    new Date(d),
  )
}

/** The month, with its year when asked: en "January", "January 2027". Always Vietnam time. */
export function formatMonth(d: Date, locale: string, year = false): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: TZ,
    month: 'long',
    ...(year && { year: 'numeric' }),
  }).format(d)
}

/** A 0..1 share as a whole percent, or null. */
export function percent(share: number | null): number | null {
  return share === null ? null : Math.round(share * 100)
}

/**
 * The number of a district core names by number ("Quan 1", with its accents), so the page can say
 * "District 1" in the reader's language; null for a district with a name, which stays as it is.
 */
export function districtNumber(label: string): string | null {
  const plain = label.normalize('NFD').replace(/\p{M}/gu, '')
  return /^quan (\d+)$/i.exec(plain)?.[1] ?? null
}

/** "12/2026" in every locale (vi-VN alone would give "12-2026"). */
export function formatMonthYear(d: Date | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    month: '2-digit',
    year: 'numeric',
    timeZone: TZ,
  }).format(new Date(d))
}
