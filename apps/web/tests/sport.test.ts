import { SPORTS, formatTime, formatWeekday, percent } from '@/lib/format'
import {
  BAND_CHIP,
  FAMILY_GRADIENT,
  SPORT_FAMILY,
  familyOf,
  monogram,
  sportVars,
} from '@/lib/sport'

test('every sport has a family, and every family a gradient', () => {
  for (const s of SPORTS) expect(FAMILY_GRADIENT[SPORT_FAMILY[s]]).toBeTruthy()
  expect(familyOf('badminton')).toBe('court')
  expect(familyOf('basketball')).toBe('hoop')
  expect(familyOf('curling')).toBe('other')
})

test('level bands 1..5 each have a chip colour', () => {
  for (const b of [1, 2, 3, 4, 5])
    expect(BAND_CHIP[b]).toMatch(/^bg-band-\d text-band-\d-foreground$/)
})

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

test('the night card takes its sport pair as CSS variables, unknown sports the other pair', () => {
  expect(sportVars('table_tennis')).toEqual({
    '--fl-deep': 'var(--sport-table-tennis-deep)',
    '--fl-lit': 'var(--sport-table-tennis)',
  })
  expect(sportVars('curling')).toEqual({
    '--fl-deep': 'var(--sport-other-deep)',
    '--fl-lit': 'var(--sport-other)',
  })
})
