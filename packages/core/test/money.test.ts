import { expect, test } from 'vitest'
import { parseVnd, sumVnd } from '../src/domain/money'

test('parseVnd accepts integer dong in common Vietnamese spellings', () => {
  expect(parseVnd('150000')).toBe(150000)
  expect(parseVnd('150.000')).toBe(150000)
  expect(parseVnd('1,500,000 ₫')).toBe(1500000)
  expect(parseVnd('200.000\u0111')).toBe(200000)
  expect(parseVnd(50000)).toBe(50000)
})

test('parseVnd rejects zero, negatives, fractions and junk', () => {
  for (const bad of ['0', '-5000', '12.5e3', 'abc', '', null, undefined, 0, -1, 1.5, NaN]) {
    expect(parseVnd(bad)).toBeNull()
  }
})

test('sumVnd adds and guards the safe integer range', () => {
  expect(sumVnd([100, 200, 300])).toBe(600)
  expect(sumVnd([])).toBe(0)
  expect(() => sumVnd([Number.MAX_SAFE_INTEGER, 10])).toThrow(RangeError)
})
