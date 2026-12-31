import { expect, test } from 'vitest'
import { whenPhrase } from '@/lib/when'
import vi from '@/messages/vi.json'

const vn = (iso: string) => new Date(`${iso}+07:00`)
// A Thursday.
const now = vn('2026-12-31T10:00:00')
const en = (iso: string, at = now) => whenPhrase(vn(iso), 'en', at)

test.each([
  ['2026-12-31T19:00:00', 'this evening'],
  ['2026-12-31T16:59:00', 'this afternoon'],
  ['2027-01-01T07:00:00', 'tomorrow morning'],
  ['2027-01-04T19:00:00', 'on Monday evening'],
  ['2027-01-03T12:00:00', 'at midday on Sunday'],
  // The same weekday a week on, and a day that is past, need their date.
  ['2027-01-07T19:00:00', 'on Thursday evening, 07/01'],
  ['2026-12-28T19:00:00', 'on Monday evening, 28/12'],
])('%s is "%s"', (iso, words) => expect(en(iso)).toBe(words))

test('days are Vietnam calendar days', () => {
  // 23:30 in Vietnam is still the day before in UTC, and so is 06:00.
  expect(en('2027-01-01T06:00:00', vn('2026-12-31T23:30:00'))).toBe('tomorrow morning')
})

test('the Vietnamese phrase has no gaps left and a small weekday', () => {
  const phrase = whenPhrase(vn('2027-01-04T19:00:00'), 'vi', now)
  expect(phrase.startsWith(vi.Dates.on.evening.replace('{weekday}', 't'))).toBe(true)
  expect(phrase).not.toMatch(/[{}]/)
  // Sunday keeps its capital.
  expect(whenPhrase(vn('2027-01-03T19:00:00'), 'vi', now)).toMatch(/ C/)
})
