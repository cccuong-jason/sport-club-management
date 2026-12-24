import { describe, expect, test } from 'vitest'
import { buildWeek, dayStart, directionsUrl, shiftDay, vnDayKey } from '@/lib/week'

const vn = (iso: string) => new Date(`${iso}+07:00`)
const at = (iso: string) => ({ startsAt: vn(iso) })

describe('buildWeek', () => {
  const now = vn('2026-12-29T23:30:00')

  test('seven Vietnam days from today, across the year end', () => {
    const week = buildWeek(now, [])
    expect(week.map((d) => d.key)).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ])
    expect(week.every((d) => d.own.length === 0)).toBe(true)
  })

  test('items land on their Vietnam day, not their UTC day', () => {
    // 06:00 in Vietnam is still the day before in UTC.
    const week = buildWeek(now, [
      at('2026-12-31T06:00:00'),
      at('2026-12-31T19:30:00'),
      at('2027-01-05T00:00:00'),
    ])
    expect(week.map((d) => d.own.length)).toEqual([0, 0, 2, 0, 0, 0, 0])
  })
})

test('day keys', () => {
  expect(vnDayKey(new Date('2026-12-29T17:00:00Z'))).toBe('2026-12-30')
  expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
  expect(dayStart('2026-12-30').toISOString()).toBe('2026-12-29T17:00:00.000Z')
})

test('directions carry the pitch only', () => {
  expect(directionsUrl({ lat: 10.788, lng: 106.702 })).toBe(
    'https://www.google.com/maps/dir/?api=1&destination=10.788,106.702',
  )
})
