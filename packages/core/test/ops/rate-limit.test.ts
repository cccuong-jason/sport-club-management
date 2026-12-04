import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { assertPolicy, slidingDecision, windowStartOf } from '../../src/ops/domain'

const W = 60_000
const P = { limit: 10, windowMs: W }

describe('windowStartOf', () => {
  test('floors to the window', () => {
    expect(windowStartOf(0, W)).toBe(0)
    expect(windowStartOf(59_999, W)).toBe(0)
    expect(windowStartOf(60_000, W)).toBe(60_000)
    expect(windowStartOf(125_000, W)).toBe(120_000)
  })
})

describe('assertPolicy', () => {
  test.each([
    [{ limit: 0, windowMs: W }],
    [{ limit: 1.5, windowMs: W }],
    [{ limit: 1, windowMs: 999 }],
    [{ limit: 1, windowMs: 1500.5 }],
  ])('%o is refused', (p) => expect(() => assertPolicy(p)).toThrow(RangeError))

  test('a sane policy passes', () =>
    expect(() => assertPolicy({ limit: 1, windowMs: 1000 })).not.toThrow())
})

describe('slidingDecision', () => {
  test('no previous window: a fixed window of `limit`', () => {
    expect(slidingDecision(P, 0, 1, 0)).toEqual({
      allowed: true,
      limit: 10,
      remaining: 9,
      resetMs: W,
    })
    expect(slidingDecision(P, 30_000, 10, 0)).toEqual({
      allowed: true,
      limit: 10,
      remaining: 0,
      resetMs: 30_000,
    })
    expect(slidingDecision(P, 30_000, 11, 0)).toMatchObject({ allowed: false, remaining: 0 })
  })

  test('the previous window counts by the share still inside the sliding window', () => {
    // Start of the window: the previous window counts fully.
    expect(slidingDecision(P, 60_000, 1, 10)).toMatchObject({ allowed: false })
    // Half way: 10 x 0.5 + 5 = 10, allowed at the limit; one more is over.
    expect(slidingDecision(P, 90_000, 5, 10)).toMatchObject({ allowed: true, remaining: 0 })
    expect(slidingDecision(P, 90_000, 6, 10)).toMatchObject({ allowed: false })
    // Near the end the previous window hardly counts (10 / 60000 of it).
    expect(slidingDecision(P, 119_999, 9, 10)).toMatchObject({ allowed: true, resetMs: 1 })
    expect(slidingDecision(P, 119_999, 10, 10)).toMatchObject({ allowed: false })
  })

  test('negative inputs count as zero', () => {
    expect(slidingDecision(P, 0, -5, -5)).toMatchObject({ allowed: true, remaining: 10 })
  })

  test('property: never allows more than the limit within one window', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: W - 1 }),
        (limit, previous, offset) => {
          let allowed = 0
          for (let n = 1; n <= limit + 5; n++) {
            if (slidingDecision({ limit, windowMs: W }, W + offset, n, previous).allowed) allowed++
          }
          expect(allowed).toBeLessThanOrEqual(limit)
        },
      ),
    )
  })

  test('property: more traffic never yields more remaining, and remaining is within 0..limit', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: W - 1 }),
        (cur, prev, more, offset) => {
          const a = slidingDecision(P, offset, cur, prev)
          const b = slidingDecision(P, offset, cur + more, prev + more)
          expect(b.remaining).toBeLessThanOrEqual(a.remaining)
          if (!a.allowed) expect(b.allowed).toBe(false)
          expect(a.remaining).toBeGreaterThanOrEqual(0)
          expect(a.remaining).toBeLessThanOrEqual(P.limit)
          expect(a.resetMs).toBeGreaterThan(0)
          expect(a.resetMs).toBeLessThanOrEqual(W)
        },
      ),
    )
  })
})
