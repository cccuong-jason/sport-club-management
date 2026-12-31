import { expect, test } from 'vitest'
import { formatDate, formatDayMonth, formatRelative, formatTime, formatVnd } from '@/lib/format'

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

test('a last moment reads "09:24" and "02/01" in both languages, in Vietnam time', () => {
  const at = '2027-01-02T02:24:00Z'
  for (const locale of ['vi', 'en']) {
    expect(formatTime(at, locale)).toBe('09:24')
    expect(formatDayMonth(at, locale)).toBe('02/01')
  }
})
