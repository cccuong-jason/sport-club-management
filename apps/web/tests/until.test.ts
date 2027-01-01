import { expect, test } from 'vitest'
import { untilOf } from '@/lib/until'

const vn = (s: string) => Date.parse(`${s}:00+07:00`)
const until = (to: string, now = '2026-12-20T09:30') => {
  const { key, count } = untilOf(vn(to), vn(now))
  return `${key} ${count}`
}

test('time to go is said as people say it', () => {
  expect(until('2026-12-20T09:30')).toBe('minutes 1')
  expect(until('2026-12-20T10:15')).toBe('minutes 45')
  expect(until('2026-12-20T18:30')).toBe('hours 9')
  expect(until('2026-12-20T18:34')).toBe('hours 9')
  expect(until('2026-12-20T18:50')).toBe('hours 9')
  expect(until('2026-12-20T19:10')).toBe('hours 10')
  expect(until('2026-12-20T18:59')).toBe('hours 9')
  expect(until('2026-12-20T19:00')).toBe('hours 10')
  expect(until('2026-12-20T19:27')).toBe('hours 10')
})

test('from a day ahead the calendar counts, in Vietnam', () => {
  expect(until('2026-12-21T09:29')).toBe('hours 24')
  expect(until('2026-12-21T19:00')).toBe('tomorrow 1')
  expect(until('2026-12-22T06:00')).toBe('days 2')
  expect(until('2026-12-22T00:10', '2026-12-20T23:50')).toBe('days 2')
})
