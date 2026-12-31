import { describe, expect, test } from 'vitest'
import { monthBounds, monthGrid, monthOf, shiftMonth } from '@/lib/month'

describe('the calendar month', () => {
  test('only a real month key is taken from the address', () => {
    expect(monthOf('2026-12')).toBe('2026-12')
    for (const raw of [undefined, '', '2026-13', '2026-00', '26-12', '2026-12-01'])
      expect(monthOf(raw)).toBeNull()
  })

  test('months step over a year', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })

  test('whole weeks, Monday to Sunday, with every day once', () => {
    const days = monthGrid('2026-12')
    expect(days[0]).toBe('2026-11-30')
    expect(days.at(-1)).toBe('2027-01-03')
    expect(new Set(days).size).toBe(35)
    // 1 February 2027 is a Monday: four weeks exactly.
    expect(monthGrid('2027-02')).toHaveLength(28)
    expect(monthGrid('2026-08')).toHaveLength(42)
  })
})

test('a month runs from midnight in Vietnam to the next first day', () => {
  expect(monthBounds('2026-12').map((d) => d.toISOString())).toEqual([
    '2026-11-30T17:00:00.000Z',
    '2026-12-31T17:00:00.000Z',
  ])
})
