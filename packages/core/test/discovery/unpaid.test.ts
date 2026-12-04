import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_DISCOVERY_CONFIG,
  evaluateOpponent,
  ratingInterval,
  unpaidPenalty,
  type OpponentInput,
} from '../../src/discovery/domain'

/*
 * Unpaid settlement obligations in opponent suggestions (ADR 0031): never an exclusion,
 * a bounded multiplicative penalty, the `unpaid_obligation` reason, and no `reliable`.
 */

const NOW = new Date('2026-12-04T05:00:00Z') // 12:00 in Asia/Ho_Chi_Minh
const DAY = 86_400_000
const WEEK = 7 * DAY
const P = DEFAULT_DISCOVERY_CONFIG.opponent.unpaidPenalty

const level = (rating: number) => ({
  rating,
  interval: ratingInterval(rating, 50),
  provisional: false,
})
const good: OpponentInput = {
  distanceM: 1000,
  radiusM: 10_000,
  viewer: level(1500),
  candidate: level(1520),
  reliability: { matches: 10, noShowRate: 0, lateCancelRate: 0 },
  lastActiveAt: new Date(NOW.getTime() - 2 * DAY),
}
const ago = (ms: number) => new Date(NOW.getTime() - ms)

describe('unpaidPenalty', () => {
  test('defaults are the documented starting values', () => {
    expect(P).toEqual({ base: 0.2, perExtra: 0.1, perWeek: 0.05, max: 0.6 })
  })

  test('nothing unpaid: no penalty', () => {
    expect(unpaidPenalty(undefined, NOW)).toBe(0)
    expect(unpaidPenalty({ count: 0, oldestOverdueAt: null }, NOW)).toBe(0)
    expect(unpaidPenalty({ count: 0, oldestOverdueAt: ago(WEEK) }, NOW)).toBe(0)
    expect(unpaidPenalty({ count: -3, oldestOverdueAt: ago(WEEK) }, NOW)).toBe(0)
    expect(unpaidPenalty({ count: Number.NaN, oldestOverdueAt: null }, NOW)).toBe(0)
    expect(unpaidPenalty({ count: Number.POSITIVE_INFINITY, oldestOverdueAt: null }, NOW)).toBe(0)
  })

  test('one obligation overdue just now: the base', () => {
    expect(unpaidPenalty({ count: 1, oldestOverdueAt: NOW }, NOW)).toBeCloseTo(0.2, 12)
    expect(unpaidPenalty({ count: 1, oldestOverdueAt: null }, NOW)).toBeCloseTo(0.2, 12)
  })

  test('each extra obligation and each week adds its share', () => {
    expect(unpaidPenalty({ count: 2, oldestOverdueAt: NOW }, NOW)).toBeCloseTo(0.3, 12)
    expect(unpaidPenalty({ count: 1, oldestOverdueAt: ago(WEEK) }, NOW)).toBeCloseTo(0.25, 12)
    expect(unpaidPenalty({ count: 1, oldestOverdueAt: ago(WEEK / 2) }, NOW)).toBeCloseTo(0.225, 12)
    expect(unpaidPenalty({ count: 3, oldestOverdueAt: ago(2 * WEEK) }, NOW)).toBeCloseTo(0.5, 12)
  })

  test('fractional counts are floored', () => {
    expect(unpaidPenalty({ count: 1.9, oldestOverdueAt: NOW }, NOW)).toBeCloseTo(0.2, 12)
    expect(unpaidPenalty({ count: 0.5, oldestOverdueAt: NOW }, NOW)).toBe(0)
  })

  test('capped at max, exactly at the boundary and beyond', () => {
    // 0.2 + 0.1 * 4 = 0.6: at the cap.
    expect(unpaidPenalty({ count: 5, oldestOverdueAt: NOW }, NOW)).toBeCloseTo(0.6, 12)
    expect(unpaidPenalty({ count: 50, oldestOverdueAt: ago(100 * WEEK) }, NOW)).toBe(0.6)
  })

  test('an overdue instant in the future (clock skew) counts as now', () => {
    expect(unpaidPenalty({ count: 1, oldestOverdueAt: new Date(NOW.getTime() + DAY) }, NOW)).toBe(
      unpaidPenalty({ count: 1, oldestOverdueAt: NOW }, NOW),
    )
  })

  test('a config can switch it off', () => {
    const off = { base: 0, perExtra: 0, perWeek: 0, max: 0 }
    expect(unpaidPenalty({ count: 9, oldestOverdueAt: ago(9 * WEEK) }, NOW, off)).toBe(0)
  })

  test('property: in 0..max; more obligations or an older one never lower it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        (count, extra, days, older) => {
          const a = unpaidPenalty({ count, oldestOverdueAt: ago(days * DAY) }, NOW)
          const b = unpaidPenalty(
            { count: count + extra, oldestOverdueAt: ago((days + older) * DAY) },
            NOW,
          )
          expect(a).toBeGreaterThanOrEqual(0)
          expect(a).toBeLessThanOrEqual(P.max)
          expect(b).toBeGreaterThanOrEqual(a)
        },
      ),
    )
  })
})

describe('evaluateOpponent with unpaid obligations', () => {
  test('a reliable club with an unpaid obligation: not excluded, lower score, warned, not "reliable"', () => {
    const clean = evaluateOpponent(good, NOW)
    const owing = evaluateOpponent({ ...good, unpaid: { count: 1, oldestOverdueAt: NOW } }, NOW)
    expect(owing.eligible).toBe(true)
    expect(owing.exclusions).toEqual([])
    expect(owing.penalty).toBeCloseTo(0.2, 12)
    expect(owing.score).toBeCloseTo(clean.score * 0.8, 12)
    expect(clean.reasons).toContain('reliable')
    expect(owing.reasons).toEqual(['level_match', 'nearby', 'recently_active', 'unpaid_obligation'])
    expect(owing.parts).toEqual(clean.parts)
  })

  test('without unpaid obligations nothing changes (absent, or a zero count)', () => {
    const base = evaluateOpponent(good, NOW)
    expect(base.penalty).toBe(0)
    expect(evaluateOpponent({ ...good, unpaid: { count: 0, oldestOverdueAt: null } }, NOW)).toEqual(
      base,
    )
  })

  test('the reason follows the fact even when the configured penalty is zero', () => {
    const cfg = {
      ...DEFAULT_DISCOVERY_CONFIG.opponent,
      unpaidPenalty: { base: 0, perExtra: 0, perWeek: 0, max: 0 },
    }
    const e = evaluateOpponent({ ...good, unpaid: { count: 2, oldestOverdueAt: NOW } }, NOW, cfg)
    expect(e.penalty).toBe(0)
    expect(e.reasons).toContain('unpaid_obligation')
    expect(e.reasons).not.toContain('reliable')
  })

  test('an unpaid club ranks below an otherwise identical clean one', () => {
    const clean = evaluateOpponent(good, NOW).score
    const owing = evaluateOpponent({ ...good, unpaid: { count: 1, oldestOverdueAt: NOW } }, NOW)
    expect(owing.score).toBeLessThan(clean)
  })

  const arbInput: fc.Arbitrary<OpponentInput> = fc.record({
    distanceM: fc.integer({ min: 0, max: 20_000 }),
    radiusM: fc.integer({ min: 0, max: 20_000 }),
    viewer: fc.integer({ min: 800, max: 2400 }).map(level),
    candidate: fc.integer({ min: 800, max: 2400 }).map(level),
    reliability: fc.record({
      matches: fc.integer({ min: 0, max: 50 }),
      noShowRate: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
      lateCancelRate: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
    }),
    lastActiveAt: fc.option(
      fc.integer({ min: 0, max: 200 }).map((d) => ago(d * DAY)),
      { nil: null },
    ),
    unpaid: fc.record({
      count: fc.integer({ min: 0, max: 10 }),
      oldestOverdueAt: fc.option(
        fc.integer({ min: 0, max: 200 }).map((d) => ago(d * DAY)),
        { nil: null },
      ),
    }),
  })

  test('property: more or older unpaid obligations never raise the score or change eligibility', () => {
    fc.assert(
      fc.property(
        arbInput,
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 60 }),
        (o, extra, days) => {
          const u = o.unpaid!
          const worse = {
            ...o,
            unpaid: {
              count: u.count + extra,
              oldestOverdueAt: new Date(
                Math.min(u.oldestOverdueAt?.getTime() ?? NOW.getTime(), NOW.getTime()) - days * DAY,
              ),
            },
          }
          const a = evaluateOpponent(o, NOW)
          const b = evaluateOpponent(worse, NOW)
          expect(b.score).toBeLessThanOrEqual(a.score + 1e-12)
          expect(b.eligible).toBe(a.eligible)
          expect(b.score).toBeGreaterThanOrEqual(0)
        },
      ),
    )
  })

  test('property: the reason appears exactly when something is unpaid; never with "reliable"', () => {
    fc.assert(
      fc.property(arbInput, (o) => {
        const e = evaluateOpponent(o, NOW)
        expect(e.reasons.includes('unpaid_obligation')).toBe((o.unpaid?.count ?? 0) > 0)
        expect(e.reasons.includes('unpaid_obligation') && e.reasons.includes('reliable')).toBe(
          false,
        )
      }),
    )
  })
})
