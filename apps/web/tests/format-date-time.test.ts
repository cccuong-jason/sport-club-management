import { expect, test } from 'vitest'
import { formatDateTime } from '@/lib/format'
import enMessages from '@/messages/en.json'
import viMessages from '@/messages/vi.json'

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
