import { describe, expect, test } from 'vitest'
import type { OpeningHoursValue, PriceValue } from '@scm/contract'
import {
  distanceM,
  factKeyOf,
  hoursOverlap,
  valuesAgree,
  weeklyIntervals,
} from '../../src/venue-truth/domain'

const price = (amountVnd: number, extra: Partial<PriceValue> = {}): PriceValue => ({
  pitchType: '7',
  dayType: 'weekday',
  from: '17:00',
  to: '22:00',
  amountVnd,
  unit: 'hour',
  ...extra,
})

describe('distanceM', () => {
  test('matches known distances', () => {
    expect(distanceM({ lat: 10.77, lng: 106.7 }, { lat: 10.77, lng: 106.7 })).toBe(0)
    // 0.001 deg latitude is ~111 m
    expect(distanceM({ lat: 10.77, lng: 106.7 }, { lat: 10.771, lng: 106.7 })).toBeCloseTo(111.2, 0)
  })
})

describe('valuesAgree', () => {
  test('location within 50 m', () => {
    const a = { lat: 10.77, lng: 106.7, accuracyM: null }
    expect(valuesAgree('location', a, { lat: 10.7703, lng: 106.7, accuracyM: 10 })).toBe(true)
    expect(valuesAgree('location', a, { lat: 10.771, lng: 106.7, accuracyM: 10 })).toBe(false)
  })
  test('price within tolerance and same unit', () => {
    expect(valuesAgree('price', price(300_000), price(320_000))).toBe(true)
    expect(valuesAgree('price', price(300_000), price(350_000))).toBe(false)
    expect(valuesAgree('price', price(50_000), price(59_000))).toBe(true) // absolute floor
    expect(valuesAgree('price', price(300_000), price(300_000, { unit: 'match' }))).toBe(false)
  })
  test('phones after normalization', () => {
    expect(valuesAgree('phone', '+84901234567', '0901 234 567')).toBe(true)
    expect(valuesAgree('zalo', '+84901234567', '+84901234568')).toBe(false)
    expect(valuesAgree('phone', 'nope', 'nope')).toBe(false)
    expect(valuesAgree('phone', 1, '+84901234567')).toBe(false)
  })
  test('names, addresses, websites', () => {
    expect(valuesAgree('name', 'San bong Hoa Mai', 'Hoa Mai')).toBe(true)
    expect(valuesAgree('name', 'San bong', 'san bong')).toBe(true)
    expect(valuesAgree('name', 'Hoa Mai', 'Phuong Nam')).toBe(false)
    expect(valuesAgree('name', 1, 'x')).toBe(false)
    expect(valuesAgree('address', '12 Le Loi, Q1', '12 Le Loi Quan 1')).toBe(true)
    expect(valuesAgree('address', 12, '12')).toBe(false)
    expect(valuesAgree('website', 'https://a.vn/', 'http://www.a.vn')).toBe(true)
    expect(valuesAgree('website', null, 'a')).toBe(false)
  })
  test('sets and scalars', () => {
    expect(valuesAgree('pitch_types', ['5', '7'], ['7', '5'])).toBe(true)
    expect(valuesAgree('pitch_types', ['5'], ['5', '7'])).toBe(false)
    expect(valuesAgree('pitch_types', '5', ['5'])).toBe(false)
    expect(valuesAgree('pitch_count', 4, 4)).toBe(true)
    expect(valuesAgree('lighting', true, false)).toBe(false)
    expect(valuesAgree('status', 'open', 'open')).toBe(true)
    expect(valuesAgree('surface', 'artificial_grass', 'natural_grass')).toBe(false)
    expect(valuesAgree('parking', true, true)).toBe(true)
    expect(valuesAgree('photo', 'a', 'a')).toBe(true)
  })
  test('opening hours that mostly overlap', () => {
    const allWeek = [0, 1, 2, 3, 4, 5, 6]
    const a: OpeningHoursValue = [{ days: allWeek, open: '05:00', close: '23:00' }]
    const b: OpeningHoursValue = [{ days: allWeek, open: '05:30', close: '23:00' }]
    const c: OpeningHoursValue = [{ days: allWeek, open: '14:00', close: '22:00' }]
    expect(valuesAgree('opening_hours', a, b)).toBe(true)
    expect(valuesAgree('opening_hours', a, c)).toBe(false)
  })
})

describe('opening hours', () => {
  test('overnight spans and the Saturday wrap', () => {
    const late: OpeningHoursValue = [{ days: [6], open: '18:00', close: '02:00' }]
    const iv = weeklyIntervals(late)
    expect(iv).toEqual([
      [0, 120],
      [6 * 1440 + 1080, 7 * 1440],
    ])
  })
  test('equal open and close means 24 hours, 24:00 is end of day', () => {
    expect(weeklyIntervals([{ days: [1], open: '00:00', close: '00:00' }])).toEqual([[1440, 2880]])
    expect(weeklyIntervals([{ days: [1], open: '06:00', close: '24:00' }])).toEqual([[1800, 2880]])
  })
  test('overlap is intersection over union, duplicate rules merge', () => {
    const a: OpeningHoursValue = [{ days: [1, 1], open: '06:00', close: '12:00' }]
    const b: OpeningHoursValue = [
      { days: [1], open: '09:00', close: '15:00' },
      { days: [1], open: '10:00', close: '11:00' },
    ]
    expect(hoursOverlap(a, b)).toBeCloseTo(3 / 9)
    expect(hoursOverlap(a, a)).toBe(1)
  })
})

describe('factKeyOf', () => {
  test('price slots and photos get their own key; other fields one', () => {
    expect(factKeyOf('price', price(1))).toBe('7|weekday|17:00-22:00')
    expect(factKeyOf('photo', 'https://x/1.jpg')).toMatch(/^[0-9a-f]{14}$/)
    expect(factKeyOf('name', 'x')).toBe('')
  })
})
