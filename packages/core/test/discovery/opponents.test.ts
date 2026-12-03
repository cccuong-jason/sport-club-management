import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  compareSuggestions,
  DEFAULT_DISCOVERY_CONFIG,
  evaluateOpponent,
  ratingInterval,
  type OpponentInput,
} from '../../src/discovery/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const DAY = 86_400_000
const cfg = DEFAULT_DISCOVERY_CONFIG.opponent

const level = (rating: number, rd = 50, provisional = false) => ({
  rating,
  interval: ratingInterval(rating, rd),
  provisional,
})

const good: OpponentInput = {
  distanceM: 1000,
  radiusM: 10_000,
  viewer: level(1500),
  candidate: level(1520),
  reliability: { matches: 10, noShowRate: 0, lateCancelRate: 0 },
  lastActiveAt: new Date(NOW.getTime() - 2 * DAY),
}

const ev = (over: Partial<OpponentInput>) => evaluateOpponent({ ...good, ...over }, NOW)

describe('evaluateOpponent', () => {
  test('a close, matched, reliable, active club gets every reason', () => {
    const e = ev({})
    expect(e.eligible).toBe(true)
    expect(e.exclusions).toEqual([])
    expect(e.reasons).toEqual(['level_match', 'nearby', 'reliable', 'recently_active'])
    expect(e.score).toBeGreaterThan(0.8)
  })

  test('uses the default config when none is given', () => {
    expect(evaluateOpponent(good, NOW)).toEqual(evaluateOpponent(good, NOW, cfg))
  })

  test('each exclusion on its own', () => {
    expect(ev({ distanceM: 10_001 }).exclusions).toEqual(['too_far'])
    expect(ev({ candidate: level(2000) }).exclusions).toEqual(['level_mismatch'])
    expect(
      ev({ reliability: { matches: 5, noShowRate: 0.26, lateCancelRate: 0 } }).exclusions,
    ).toEqual(['unreliable'])
    expect(ev({ lastActiveAt: null }).exclusions).toEqual(['inactive'])
    expect(ev({ lastActiveAt: new Date(NOW.getTime() - 181 * DAY) }).exclusions).toEqual([
      'inactive',
    ])
    expect(ev({ lastActiveAt: null, distanceM: 1e6 }).eligible).toBe(false)
  })

  test('boundaries are inclusive where the rule says "at most"', () => {
    expect(ev({ distanceM: 10_000 }).exclusions).toEqual([])
    expect(
      ev({ reliability: { matches: 5, noShowRate: 0.25, lateCancelRate: 0 } }).exclusions,
    ).toEqual([])
    expect(ev({ lastActiveAt: new Date(NOW.getTime() - 180 * DAY) }).exclusions).toEqual([])
    // Intervals touching at one point overlap.
    expect(
      ev({
        viewer: { rating: 1500, interval: { lo: 1400, hi: 1600 } },
        candidate: { rating: 1700, interval: { lo: 1600, hi: 1800 }, provisional: false },
      }).exclusions,
    ).toEqual([])
  })

  test('few matches: reliability unknown, never excluded for no-shows, no "reliable" reason', () => {
    const e = ev({ reliability: { matches: 4, noShowRate: 1, lateCancelRate: 1 } })
    expect(e.exclusions).toEqual([])
    expect(e.reasons).not.toContain('reliable')
    expect(e.parts.reliability).toBe(cfg.unknownReliability)
    expect(
      ev({ reliability: { matches: 9, noShowRate: null, lateCancelRate: null } }).parts.reliability,
    ).toBe(cfg.unknownReliability)
  })

  test('each reason at its boundary', () => {
    expect(ev({ candidate: level(1650) }).reasons).toContain('level_match')
    expect(ev({ candidate: level(1651) }).reasons).not.toContain('level_match')
    expect(ev({ candidate: level(1520, 50, true) }).reasons).not.toContain('level_match')
    expect(ev({ distanceM: 5000 }).reasons).toContain('nearby')
    expect(ev({ distanceM: 5001 }).reasons).not.toContain('nearby')
    expect(
      ev({ reliability: { matches: 10, noShowRate: 0.1, lateCancelRate: 0.15 } }).reasons,
    ).toContain('reliable')
    expect(
      ev({ reliability: { matches: 10, noShowRate: 0.11, lateCancelRate: 0 } }).reasons,
    ).not.toContain('reliable')
    expect(
      ev({ reliability: { matches: 10, noShowRate: 0, lateCancelRate: 0.16 } }).reasons,
    ).not.toContain('reliable')
    expect(ev({ lastActiveAt: new Date(NOW.getTime() - 30 * DAY) }).reasons).toContain(
      'recently_active',
    )
    expect(ev({ lastActiveAt: new Date(NOW.getTime() - 31 * DAY) }).reasons).not.toContain(
      'recently_active',
    )
  })

  test('activity in the future counts as now; a zero radius gives no distance credit', () => {
    expect(ev({ lastActiveAt: new Date(NOW.getTime() + DAY) }).parts.activity).toBe(1)
    expect(ev({ radiusM: 0, distanceM: 0 }).parts.distance).toBe(0)
  })

  const arb = fc.record({
    distanceM: fc.double({ min: 0, max: 30_000, noNaN: true }),
    radiusM: fc.double({ min: 50, max: 30_000, noNaN: true }),
    viewer: fc
      .tuple(
        fc.double({ min: 800, max: 2200, noNaN: true }),
        fc.double({ min: 30, max: 350, noNaN: true }),
      )
      .map(([r, d]) => level(r, d)),
    candidate: fc
      .tuple(
        fc.double({ min: 800, max: 2200, noNaN: true }),
        fc.double({ min: 30, max: 350, noNaN: true }),
        fc.boolean(),
      )
      .map(([r, d, p]) => level(r, d, p)),
    reliability: fc.record({
      matches: fc.integer({ min: 0, max: 50 }),
      noShowRate: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
      lateCancelRate: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
    }),
    lastActiveAt: fc.option(
      fc.integer({ min: -10, max: 400 }).map((d) => new Date(NOW.getTime() - d * DAY)),
      { nil: null },
    ),
  })

  test('property: score in 0..1 and reasons never contradict exclusions', () => {
    fc.assert(
      fc.property(arb, (o) => {
        const e = evaluateOpponent(o, NOW)
        expect(e.score).toBeGreaterThanOrEqual(0)
        expect(e.score).toBeLessThanOrEqual(1)
        if (e.reasons.includes('level_match')) expect(e.exclusions).not.toContain('level_match')
        if (e.reasons.includes('reliable')) expect(e.exclusions).not.toContain('unreliable')
        if (e.reasons.includes('recently_active')) expect(e.exclusions).not.toContain('inactive')
        expect(e.eligible).toBe(e.exclusions.length === 0)
      }),
    )
  })

  test('property: closer is never worse and never becomes ineligible', () => {
    fc.assert(
      fc.property(arb, fc.double({ min: 0, max: 1, noNaN: true }), (o, f) => {
        const a = evaluateOpponent(o, NOW)
        const b = evaluateOpponent({ ...o, distanceM: o.distanceM * f }, NOW)
        expect(b.score).toBeGreaterThanOrEqual(a.score)
        if (a.eligible) expect(b.eligible).toBe(true)
      }),
    )
  })

  test('property: a smaller rating gap is never worse', () => {
    fc.assert(
      fc.property(arb, fc.double({ min: 0, max: 1, noNaN: true }), (o, f) => {
        const gap = o.candidate.rating - o.viewer.rating
        const closer = { ...o.candidate, rating: o.viewer.rating + gap * f }
        expect(evaluateOpponent({ ...o, candidate: closer }, NOW).score).toBeGreaterThanOrEqual(
          evaluateOpponent(o, NOW).score,
        )
      }),
    )
  })

  test('property: fewer no-shows or late cancels, or more recent activity, is never worse', () => {
    fc.assert(
      fc.property(
        arb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 400 }),
        (o, f, days) => {
          const better = {
            ...o,
            reliability: {
              ...o.reliability,
              noShowRate: o.reliability.noShowRate === null ? null : o.reliability.noShowRate * f,
              lateCancelRate:
                o.reliability.lateCancelRate === null ? null : o.reliability.lateCancelRate * f,
            },
            lastActiveAt: new Date(
              Math.max(o.lastActiveAt?.getTime() ?? -Infinity, NOW.getTime() - days * DAY),
            ),
          }
          const a = evaluateOpponent(o, NOW)
          const b = evaluateOpponent(better, NOW)
          expect(b.score).toBeGreaterThanOrEqual(a.score)
          if (a.eligible) expect(b.eligible).toBe(true)
        },
      ),
    )
  })
})

describe('compareSuggestions', () => {
  test('best score first, then club id', () => {
    const list = [
      { score: 0.5, clubId: 'b' },
      { score: 0.9, clubId: 'z' },
      { score: 0.5, clubId: 'a' },
      { score: 0.5, clubId: 'a' },
    ]
    expect([...list].sort(compareSuggestions).map((x) => x.clubId)).toEqual(['z', 'a', 'a', 'b'])
  })
})
