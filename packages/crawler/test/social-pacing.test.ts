import { describe, expect, test } from 'vitest'
import fc from 'fast-check'
import {
  checkPacing,
  DEFAULT_PACING,
  DEFAULT_REVISIT_HOURS,
  failureBackoffMs,
  inActiveHours,
  localDay,
  localMinutes,
  parseClock,
  randomIn,
} from '../src'

const HOUR = 3_600_000

describe('local time in Asia/Ho_Chi_Minh', () => {
  test('the local day turns at 17:00 UTC', () => {
    expect(localDay(new Date('2026-12-04T16:59:59.999Z'))).toBe('2026-12-04')
    expect(localDay(new Date('2026-12-04T17:00:00Z'))).toBe('2026-12-05')
    expect(localDay(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01-01')
  })

  test('minutes since local midnight', () => {
    expect(localMinutes(new Date('2026-12-04T17:00:00Z'))).toBe(0)
    expect(localMinutes(new Date('2026-12-05T03:00:00Z'))).toBe(600)
    expect(localMinutes(new Date('2026-12-05T16:59:00Z'))).toBe(23 * 60 + 59)
  })

  test('parseClock reads HH:MM and refuses anything else', () => {
    expect(parseClock('00:00')).toBe(0)
    expect(parseClock('21:30')).toBe(1290)
    for (const bad of ['24:00', '9:00', '12:60', 'noon', '']) {
      expect(() => parseClock(bad)).toThrow(/Invalid clock time/)
    }
  })
})

describe('active hours', () => {
  const day = { start: '08:00', end: '21:30' }
  const at = (local: string) => new Date(`2026-12-05T${local}:00+07:00`)

  test('start is inside, end is outside', () => {
    expect(inActiveHours(at('07:59'), day)).toBe(false)
    expect(inActiveHours(at('08:00'), day)).toBe(true)
    expect(inActiveHours(at('21:29'), day)).toBe(true)
    expect(inActiveHours(at('21:30'), day)).toBe(false)
  })

  test('a window across midnight', () => {
    const night = { start: '22:00', end: '02:00' }
    expect(inActiveHours(at('23:00'), night)).toBe(true)
    expect(inActiveHours(at('01:59'), night)).toBe(true)
    expect(inActiveHours(at('02:00'), night)).toBe(false)
    expect(inActiveHours(at('12:00'), night)).toBe(false)
  })

  test('equal start and end means always', () => {
    expect(inActiveHours(at('03:00'), { start: '00:00', end: '00:00' })).toBe(true)
  })
})

describe('randomIn', () => {
  test('bounds, order and clamping of the random source', () => {
    expect(randomIn([10, 20], () => 0)).toBe(10)
    expect(randomIn([10, 20], () => 0.999999)).toBe(20)
    expect(randomIn([20, 10], () => 0)).toBe(10)
    expect(randomIn([5, 5], () => 0.7)).toBe(5)
    expect(randomIn([10, 20], () => -1)).toBe(10)
    expect(randomIn([10, 20], () => 2)).toBe(20)
  })

  test('property: always an integer inside the range', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (a, b, r) => {
          const v = randomIn([a, b], () => r)
          return Number.isInteger(v) && v >= Math.min(a, b) && v <= Math.max(a, b)
        },
      ),
    )
  })
})

describe('failure backoff', () => {
  test('2 h doubling, capped at the revisit interval, at least 1 h', () => {
    const week = 168 * HOUR
    expect(failureBackoffMs(1, week)).toBe(2 * HOUR)
    expect(failureBackoffMs(2, week)).toBe(4 * HOUR)
    expect(failureBackoffMs(3, week)).toBe(8 * HOUR)
    expect(failureBackoffMs(20, week)).toBe(week)
    expect(failureBackoffMs(0, week)).toBe(2 * HOUR)
    expect(failureBackoffMs(1, 30 * 60_000)).toBe(HOUR)
    expect(failureBackoffMs(1e9, week)).toBe(week)
  })
})

describe('pacing config', () => {
  test('the defaults are valid and match the ADR', () => {
    expect(checkPacing(DEFAULT_PACING.facebook)).toBe(DEFAULT_PACING.facebook)
    expect(checkPacing(DEFAULT_PACING.tiktok)).toBe(DEFAULT_PACING.tiktok)
    expect(DEFAULT_PACING.facebook).toMatchObject({
      dailyNavigations: 40,
      navigationsPerTick: 4,
      gapMs: [45_000, 150_000],
      scrollsPerPage: 4,
    })
    expect(DEFAULT_PACING.tiktok).toMatchObject({ dailyNavigations: 30, gapMs: [30_000, 120_000] })
    expect(DEFAULT_REVISIT_HOURS).toEqual({
      fb_page: 72,
      fb_group: 24,
      tiktok_profile: 168,
      tiktok_search: 168,
    })
  })

  test.each([
    ['dailyNavigations', { dailyNavigations: -1 }],
    ['navigationsPerTick', { navigationsPerTick: 1.5 }],
    ['gapMs', { gapMs: [10, 5] as const }],
    ['scrollsPerPage', { scrollsPerPage: 21 }],
    ['scrollPauseMs', { scrollPauseMs: [5, -1] as const }],
    ['activeHours', { activeHours: { start: '8:00', end: '21:30' } }],
    ['navigationTimeoutMs', { navigationTimeoutMs: 0 }],
    ['maxWaitMs', { maxWaitMs: -5 }],
  ])('refuses a bad %s', (field, over) => {
    expect(() => checkPacing({ ...DEFAULT_PACING.facebook, ...over })).toThrow(
      `Invalid pacing: ${field}`,
    )
  })
})
