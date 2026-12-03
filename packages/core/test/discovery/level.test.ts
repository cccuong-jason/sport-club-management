import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  bandsOf,
  effectiveLevel,
  fitsDeclaredBands,
  INITIAL_LEVEL,
  levelRange,
  overlaps,
  ratingInterval,
} from '../../src/discovery/domain'
import { inflateDeviation, levelBand } from '../../src/matches/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const DAY = 86_400_000

describe('rating intervals', () => {
  test('rating +- k deviations, k = 2 by default', () => {
    expect(ratingInterval(1500, 100)).toEqual({ lo: 1300, hi: 1700 })
    expect(ratingInterval(1500, 100, 1)).toEqual({ lo: 1400, hi: 1600 })
  })

  test('overlap is inclusive at the edges and symmetric', () => {
    expect(overlaps({ lo: 0, hi: 10 }, { lo: 10, hi: 20 })).toBe(true)
    expect(overlaps({ lo: 0, hi: 10 }, { lo: 10.0001, hi: 20 })).toBe(false)
    fc.assert(
      fc.property(
        fc.double({ noNaN: true }),
        fc.double({ noNaN: true }),
        fc.double({ noNaN: true }),
        fc.double({ noNaN: true }),
        (a, b, c, d) => {
          const x = { lo: Math.min(a, b), hi: Math.max(a, b) }
          const y = { lo: Math.min(c, d), hi: Math.max(c, d) }
          expect(overlaps(x, y)).toBe(overlaps(y, x))
        },
      ),
    )
  })

  test('bands of an interval match levelBand at both ends, band edges included', () => {
    expect(bandsOf({ lo: 1349.99, hi: 1350 })).toEqual({ bandMin: 1, bandMax: 2 })
    expect(bandsOf({ lo: 1450, hi: 1649.99 })).toEqual({ bandMin: 3, bandMax: 4 })
    expect(bandsOf({ lo: -1e9, hi: 1e9 })).toEqual({ bandMin: 1, bandMax: 5 })
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 3000, noNaN: true }),
        fc.double({ min: 0, max: 3000, noNaN: true }),
        (a, b) => {
          const lo = Math.min(a, b)
          const hi = Math.max(a, b)
          const r = bandsOf({ lo, hi })
          expect(r.bandMin).toBe(levelBand(lo))
          expect(r.bandMax).toBe(levelBand(hi))
          expect(r.bandMin).toBeLessThanOrEqual(r.bandMax)
        },
      ),
    )
  })
})

describe('fitsDeclaredBands', () => {
  test('every declared band pair against a narrow interval in band 2', () => {
    const viewer = { lo: 1360, hi: 1440 } // band 2 only
    for (let min = 1; min <= 5; min++) {
      for (let max = min; max <= 5; max++) {
        expect(fitsDeclaredBands(viewer, min, max)).toBe(min <= 2 && max >= 2)
      }
    }
  })

  test('a provisional (wide) interval fits every band', () => {
    const wide = ratingInterval(1500, 350)
    for (let b = 1; b <= 5; b++) expect(fitsDeclaredBands(wide, b, b)).toBe(true)
  })

  test('property: widening the interval never loses a fit', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 800, max: 2200, noNaN: true }),
        fc.double({ min: 0, max: 350, noNaN: true }),
        fc.double({ min: 0, max: 350, noNaN: true }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        (r, rd, extra, a, b) => {
          const [min, max] = a <= b ? [a, b] : [b, a]
          if (fitsDeclaredBands(ratingInterval(r, rd), min, max)) {
            expect(fitsDeclaredBands(ratingInterval(r, rd + extra), min, max)).toBe(true)
          }
        },
      ),
    )
  })
})

describe('effectiveLevel and levelRange', () => {
  test('no idle period: unchanged', () => {
    const s = {
      rating: 1600,
      deviation: 60,
      volatility: 0.06,
      ratedMatches: 10,
      lastRatedAt: new Date(NOW.getTime() - 10 * DAY),
    }
    expect(effectiveLevel(s, NOW)).toEqual({
      rating: 1600,
      deviation: 60,
      volatility: 0.06,
      ratedMatches: 10,
    })
  })

  test('idle periods grow the deviation exactly like the matches domain, capped at 350', () => {
    const s = {
      rating: 1600,
      deviation: 60,
      volatility: 0.06,
      ratedMatches: 10,
      lastRatedAt: new Date(NOW.getTime() - 95 * DAY),
    }
    const grown = inflateDeviation({ rating: 1600, deviation: 60, volatility: 0.06 }, 3)
    expect(effectiveLevel(s, NOW).deviation).toBeCloseTo(grown.deviation, 12)
    const ancient = { ...s, lastRatedAt: new Date(NOW.getTime() - 1e6 * DAY), volatility: 1 }
    expect(effectiveLevel(ancient, NOW).deviation).toBe(350)
  })

  test('levelRange: rounded numbers, bands, provisional flag, raw interval', () => {
    const r = levelRange(
      { rating: 1300.4, deviation: 50.4, volatility: 0.06, ratedMatches: 10, lastRatedAt: NOW },
      NOW,
    )
    expect(r).toMatchObject({
      rating: 1300,
      deviation: 50,
      bandMin: 1,
      bandMax: 2,
      provisional: false,
    })
    expect(r.interval.lo).toBeCloseTo(1199.6, 9)
    expect(levelRange(INITIAL_LEVEL, NOW)).toMatchObject({
      rating: 1500,
      deviation: 350,
      bandMin: 1,
      bandMax: 5,
      provisional: true,
    })
    // Few matches: provisional even with a small deviation.
    expect(levelRange({ ...INITIAL_LEVEL, deviation: 50, ratedMatches: 4 }, NOW).provisional).toBe(
      true,
    )
    expect(levelRange(INITIAL_LEVEL, NOW, 1).interval).toEqual({ lo: 1150, hi: 1850 })
  })
})
