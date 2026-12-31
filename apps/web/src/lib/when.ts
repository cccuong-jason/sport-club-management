import en from '@/messages/en.json'
import vi from '@/messages/vi.json'
import { formatDayMonth, formatWeekdayName } from './format'
import { shiftDay, vnDayKey } from './week'

const HOUR = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  hourCycle: 'h23',
})

/** Morning to 11:00, noon to 13:00, evening from 17:00 (as "tonight" in `kickoff.ts`), Vietnam time. */
export function partOfDay(d: Date): 'morning' | 'noon' | 'afternoon' | 'evening' {
  const h = Number(HOUR.format(d))
  return h < 11 ? 'morning' : h < 13 ? 'noon' : h < 17 ? 'afternoon' : 'evening'
}

/**
 * When something is, to stand inside a sentence (`{when}` in the `Lead` messages): en "this evening",
 * "tomorrow morning", "on Monday evening"; with the date from a week away, and on a day that is past.
 * It carries its own "on" in English. Read from the files like `formatDateTime`, so any part can call it.
 */
export function whenPhrase(date: Date | string, locale: string, now: Date): string {
  const d = new Date(date)
  const m = locale === 'en' ? en.Dates : vi.Dates
  const part = partOfDay(d)
  const [day, today] = [vnDayKey(d), vnDayKey(now)]
  if (day === today) return m.this[part]
  if (day === shiftDay(today, 1)) return m.next[part]
  const name = formatWeekdayName(d, locale)
  // Inside a sentence the Vietnamese weekday starts small, except Sunday, which is a name.
  const weekday = locale === 'en' || !/^th/i.test(name) ? name : `t${name.slice(1)}`
  const phrase = m.on[part].replace('{weekday}', weekday)
  if (day > today && day < shiftDay(today, 7)) return phrase
  return m.dated.replace('{when}', phrase).replace('{date}', formatDayMonth(d, locale))
}
