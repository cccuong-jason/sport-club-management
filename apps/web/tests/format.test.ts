import { expect, test } from 'vitest'
import enMessages from '@/messages/en.json'
import viMessages from '@/messages/vi.json'
import { formatDate, formatDateTime, formatDayMonth, formatRelative, formatVnd } from '@/lib/format'

test('formats VND without decimals or dollar signs', () => {
  const s = formatVnd(150000)
  expect(s).toMatch(/^150\.000\s₫$/)
  expect(formatVnd(1_500_000)).toContain('1.500.000')
  expect(s).not.toContain('$')
})

test('formats dates in Vietnam time', () => {
  // 23:30 UTC on the 13th is already the 14th in Hanoi.
  expect(formatDate(new Date('2026-12-13T23:30:00Z'), 'vi')).toBe('14/12/2026')
  expect(formatDate(new Date('2026-12-13T23:30:00Z'), 'en')).toBe('14/12/2026')
})

test('relative time follows the locale', () => {
  const now = new Date('2026-12-14T10:00:00Z')
  const twoHoursAgo = new Date('2026-12-14T08:00:00Z')
  expect(formatRelative(twoHoursAgo, 'en', now)).toBe('2 hours ago')
  expect(formatRelative(twoHoursAgo, 'vi', now)).toBe(
    new Intl.RelativeTimeFormat('vi', { numeric: 'auto' }).format(-2, 'hour'),
  )
})

test('day and month use a slash in both locales', () => {
  const d = new Date('2026-11-28T10:00:00Z')
  expect(formatDayMonth(d, 'vi')).toBe('28/11')
  expect(formatDayMonth(d, 'en')).toBe('28/11')
})

test('a time with its day is the words of the messages file, in Vietnam time', () => {
  const words = { vi: viMessages.Dates.dateTime, en: enMessages.Dates.dateTime }
  for (const locale of ['vi', 'en'] as const) {
    const say = (time: string, date: string) =>
      words[locale].replace('{time}', time).replace('{date}', date)
    expect(formatDateTime('2027-01-02T02:24:00Z', locale)).toBe(say('09:24', '02/01'))
    // Past midnight here, still the day before in UTC.
    expect(formatDateTime(new Date('2026-12-31T17:05:00Z'), locale)).toBe(say('00:05', '01/01'))
  }
  expect(formatDateTime('2027-01-02T02:24:00Z', 'en')).toBe('09:24\u00a0on\u00a002/01')
})
