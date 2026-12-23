import { districtNumber, formatTime, formatWeekday, givenName, percent } from '@/lib/format'
import { monogram, sportBar } from '@/lib/sport'

test('monogram takes the first and last word, skipping club prefixes', () => {
  expect(monogram('FC Ben Nghe')).toBe('BN')
  expect(monogram('Tran Manager')).toBe('TM')
  expect(monogram('Saigon')).toBe('SA')
  expect(monogram('FC')).toBe('FC')
})

test('times and weekdays are Vietnam time', () => {
  const d = '2026-12-19T12:30:00Z' // 19:30 on a Saturday in Ho Chi Minh City
  expect(formatTime(d, 'vi')).toBe('19:30')
  expect(formatWeekday(d, 'en')).toBe('Sat')
  expect(percent(0.876)).toBe(88)
  expect(percent(null)).toBeNull()
})

test('a card takes its sport bar as a CSS variable, unknown sports the other bar', () => {
  expect(sportBar('table_tennis')).toEqual({
    '--bar': 'var(--sport-table-tennis)',
    '--tint': 'hsl(var(--tint-table-tennis))',
  })
  expect(sportBar('curling')).toEqual({
    '--bar': 'var(--sport-other)',
    '--tint': 'hsl(var(--tint-other))',
  })
})

test('the greeting uses the given name, the last word of a Vietnamese name', () => {
  expect(givenName('Tran Manager')).toBe('Manager')
  expect(givenName('  Nguyen Van  Nam ')).toBe('Nam')
  expect(givenName('Mai')).toBe('Mai')
})

test('a numbered district is named in the reader language, a named one stays', () => {
  // "Quan 7" as core writes it, with its accents.
  expect(districtNumber('Qu\u1eadn 7')).toBe('7')
  expect(districtNumber('Phu Nhuan')).toBeNull()
  expect(districtNumber('Quan Tan Binh')).toBeNull()
})
