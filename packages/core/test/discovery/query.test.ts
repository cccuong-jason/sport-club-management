import { DomainError } from '../../src/domain/context'
import { describe, expect, test } from 'vitest'
import {
  DiscoveryError,
  MIN_RADIUS_M,
  parseArea,
  parseLimit,
  parsePriceRange,
  parseSearchText,
  parseTimeWindow,
} from '../../src/discovery/domain'

const rules = { maxRadiusM: 20_000, defaultRadiusM: 5000, maxBoxDeg: 0.5 }
const NOW = new Date('2026-12-01T00:00:00Z')
const DAY = 86_400_000

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof DiscoveryError) return e.problemCode
    if (e instanceof DomainError) return e.code
    throw e
  }
  return 'ok'
}

describe('parseArea', () => {
  test('a point with the default radius, or an explicit one at both limits', () => {
    expect(parseArea({ lat: 10, lng: 106 }, rules)).toEqual({
      kind: 'point',
      center: { lat: 10, lng: 106 },
      radiusM: 5000,
    })
    expect(parseArea({ lat: 10, lng: 106, radiusM: 20_000 }, rules)).toMatchObject({
      radiusM: 20_000,
    })
    expect(parseArea({ lat: 10, lng: 106, radiusM: MIN_RADIUS_M }, rules)).toMatchObject({
      radiusM: MIN_RADIUS_M,
    })
    expect(parseArea({ lat: -90, lng: -180 }, rules)).toMatchObject({ kind: 'point' })
    expect(parseArea({ lat: 90, lng: 180 }, rules)).toMatchObject({ kind: 'point' })
  })

  test('point refusals', () => {
    expect(codeOf(() => parseArea({ lat: 10, lng: 106, radiusM: 20_001 }, rules))).toBe(
      'radius_too_large',
    )
    expect(codeOf(() => parseArea({ lat: 10, lng: 106, radiusM: 49 }, rules))).toBe(
      'invalid_location',
    )
    expect(codeOf(() => parseArea({ lat: 10, lng: 106, radiusM: Number.NaN }, rules))).toBe(
      'invalid_location',
    )
    expect(codeOf(() => parseArea({ lat: 10 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ lng: 10 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ lat: 90.0001, lng: 0 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ lat: 0, lng: -180.5 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ lat: Number.NaN, lng: 0 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ radiusM: 100 }, rules))).toBe('invalid_location')
    expect(codeOf(() => parseArea({ lat: 1, lng: 1, minLat: 0 }, rules))).toBe('invalid_location')
  })

  test('a box with its centre, at the maximum span', () => {
    expect(parseArea({ minLat: 10, minLng: 106, maxLat: 10.5, maxLng: 106.5 }, rules)).toEqual({
      kind: 'box',
      center: { lat: 10.25, lng: 106.25 },
      minLat: 10,
      minLng: 106,
      maxLat: 10.5,
      maxLng: 106.5,
    })
  })

  test('box refusals', () => {
    expect(codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 11 }, rules))).toBe(
      'invalid_bbox',
    )
    expect(
      codeOf(() => parseArea({ minLat: 11, minLng: 106, maxLat: 10, maxLng: 107 }, rules)),
    ).toBe('invalid_bbox')
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 10, maxLng: 106.1 }, rules)),
    ).toBe('invalid_bbox')
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 107, maxLat: 10.1, maxLng: 106 }, rules)),
    ).toBe('invalid_bbox')
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 10.6, maxLng: 106.1 }, rules)),
    ).toBe('bbox_too_large')
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 10.1, maxLng: 106.51 }, rules)),
    ).toBe('bbox_too_large')
    expect(
      codeOf(() => parseArea({ minLat: -91, minLng: 106, maxLat: 10, maxLng: 106.1 }, rules)),
    ).toBe('invalid_location')
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 10.1, maxLng: 181 }, rules)),
    ).toBe('invalid_location')
    const pointOnly = { maxRadiusM: 1000, defaultRadiusM: 500 }
    expect(
      codeOf(() => parseArea({ minLat: 10, minLng: 106, maxLat: 10.1, maxLng: 106.1 }, pointOnly)),
    ).toBe('invalid_location')
  })

  test('nothing given: refused, unless optional', () => {
    expect(codeOf(() => parseArea({}, rules))).toBe('invalid_location')
    expect(parseArea({}, { ...rules, optional: true })).toBeNull()
  })
})

describe('parseSearchText', () => {
  test('folds accents, case and punctuation; undefined means no filter', () => {
    expect(parseSearchText(undefined)).toBeNull()
    expect(parseSearchText('  Phu-Tho!! ')).toBe('phu tho')
    expect(parseSearchText(`S${String.fromCodePoint(0xe2)}n`)).toBe('san')
    expect(parseSearchText(`${String.fromCodePoint(0x110)}a`)).toBe('da')
    expect(parseSearchText('a1')).toBe('a1')
  })

  test('fewer than 2 letters or digits is query_too_short', () => {
    for (const q of ['', ' ', 'a', ' a ', '!!', '-x-']) {
      expect(codeOf(() => parseSearchText(q))).toBe('query_too_short')
    }
    expect(parseSearchText('a b')).toBe('a b')
  })
})

describe('parsePriceRange', () => {
  test('open ends and exact bounds', () => {
    expect(parsePriceRange(undefined, undefined)).toBeNull()
    expect(parsePriceRange(100, undefined)).toEqual({ min: 100, max: Number.MAX_SAFE_INTEGER })
    expect(parsePriceRange(undefined, 0)).toEqual({ min: 0, max: 0 })
    expect(parsePriceRange(5, 5)).toEqual({ min: 5, max: 5 })
  })

  test('refusals: inverted, negative, fractional, unsafe', () => {
    expect(codeOf(() => parsePriceRange(6, 5))).toBe('invalid_price_range')
    expect(codeOf(() => parsePriceRange(-1, 5))).toBe('invalid_price_range')
    expect(codeOf(() => parsePriceRange(1.5, 5))).toBe('invalid_price_range')
    expect(codeOf(() => parsePriceRange(0, Number.MAX_SAFE_INTEGER + 2))).toBe(
      'invalid_price_range',
    )
  })
})

describe('parseTimeWindow', () => {
  const r = { defaultDays: 14, maxDays: 30 }
  const at = (d: number) => new Date(NOW.getTime() + d * DAY)

  test('defaults to now .. now + 14 days', () => {
    expect(parseTimeWindow(undefined, undefined, NOW, r)).toEqual({ from: NOW, to: at(14) })
  })

  test('a future from: the default end counts from it', () => {
    expect(parseTimeWindow(at(2), undefined, NOW, r)).toEqual({ from: at(2), to: at(16) })
  })

  test('a past from starts now; exactly maxDays is allowed', () => {
    expect(parseTimeWindow(at(-1), at(5), NOW, r)).toEqual({ from: NOW, to: at(5) })
    expect(parseTimeWindow(NOW, at(30), NOW, r)).toEqual({ from: NOW, to: at(30) })
  })

  test('refusals', () => {
    expect(codeOf(() => parseTimeWindow(at(2), at(2), NOW, r))).toBe('invalid_time_window')
    expect(codeOf(() => parseTimeWindow(at(3), at(2), NOW, r))).toBe('invalid_time_window')
    expect(codeOf(() => parseTimeWindow(at(-3), NOW, NOW, r))).toBe('invalid_time_window')
    expect(codeOf(() => parseTimeWindow(new Date(Number.NaN), undefined, NOW, r))).toBe(
      'invalid_time_window',
    )
    expect(codeOf(() => parseTimeWindow(NOW, new Date(at(30).getTime() + 1), NOW, r))).toBe(
      'time_window_too_large',
    )
  })
})

describe('parseLimit', () => {
  test('default, bounds and refusals', () => {
    expect(parseLimit(undefined, 50, 20)).toBe(20)
    expect(parseLimit(1, 50, 20)).toBe(1)
    expect(parseLimit(50, 50, 20)).toBe(50)
    for (const n of [0, 51, 1.5, Number.NaN])
      expect(codeOf(() => parseLimit(n, 50, 20))).toBe('validation_failed')
  })
})
