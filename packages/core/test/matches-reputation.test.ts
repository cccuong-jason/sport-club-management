import { describe, expect, test } from 'vitest'
import {
  addReliability,
  EMPTY_RELIABILITY,
  fairPlayScore,
  glicko2,
  idlePeriods,
  inflateDeviation,
  INITIAL_GLICKO,
  isProvisionalLevel,
  levelBand,
  rateMatch,
  reliabilityRates,
  REPUTATION,
  type ReliabilityKind,
} from '../src/matches/domain'

const DAY = 86_400_000
const T0 = new Date('2026-01-01T00:00:00Z')
const day = (n: number) => new Date(T0.getTime() + n * DAY)

describe('reliability (recency-weighted)', () => {
  test('no observations: no rate', () => {
    expect(reliabilityRates(EMPTY_RELIABILITY)).toEqual({ noShowRate: null, lateCancelRate: null })
  })

  test('same-day observations weigh equally', () => {
    let s = EMPTY_RELIABILITY
    for (const k of ['showed', 'showed', 'no_show', 'late_cancel'] as ReliabilityKind[])
      s = addReliability(s, k, T0)
    expect(reliabilityRates(s)).toEqual({ noShowRate: 0.25, lateCancelRate: 0.25 })
    expect(s).toMatchObject({ matches: 4, noShows: 1, lateCancels: 1 })
  })

  test('an old no-show weighs half after one half-life', () => {
    let s = addReliability(EMPTY_RELIABILITY, 'no_show', T0)
    s = addReliability(s, 'showed', day(REPUTATION.reliabilityHalfLifeDays))
    // weights: no-show 0.5, showed 1 -> 0.5 / 1.5
    expect(reliabilityRates(s).noShowRate).toBeCloseTo(1 / 3, 10)
  })

  test('arrival order does not matter', () => {
    const events: Array<[ReliabilityKind, Date]> = [
      ['showed', day(0)],
      ['no_show', day(30)],
      ['showed', day(200)],
      ['late_cancel', day(90)],
    ]
    const forward = events.reduce((s, [k, d]) => addReliability(s, k, d), EMPTY_RELIABILITY)
    const backward = [...events]
      .reverse()
      .reduce((s, [k, d]) => addReliability(s, k, d), EMPTY_RELIABILITY)
    expect(reliabilityRates(backward).noShowRate).toBeCloseTo(
      reliabilityRates(forward).noShowRate!,
      10,
    )
    expect(reliabilityRates(backward).lateCancelRate).toBeCloseTo(
      reliabilityRates(forward).lateCancelRate!,
      10,
    )
    expect(backward.decayedAt).toEqual(day(200))
  })

  test('a recent no-show counts more than an old one', () => {
    const oldNoShow = addReliability(
      addReliability(EMPTY_RELIABILITY, 'no_show', day(0)),
      'showed',
      day(300),
    )
    const newNoShow = addReliability(
      addReliability(EMPTY_RELIABILITY, 'showed', day(0)),
      'no_show',
      day(300),
    )
    expect(reliabilityRates(newNoShow).noShowRate!).toBeGreaterThan(
      reliabilityRates(oldNoShow).noShowRate!,
    )
  })
})

describe('fair play (Bayesian average)', () => {
  test('a new team sits at the prior', () => {
    expect(fairPlayScore(0, 0)).toBe(REPUTATION.fairPlayPriorMean)
  })
  test('one bad rating does not make a team extreme', () => {
    expect(fairPlayScore(1, 1)).toBeCloseTo((4 * 5 + 1) / 6, 10)
    expect(fairPlayScore(1, 1)).toBeGreaterThan(3)
  })
  test('many ratings dominate the prior', () => {
    expect(fairPlayScore(2 * 200, 200)).toBeCloseTo((20 + 400) / 205, 10)
    expect(fairPlayScore(2 * 200, 200)).toBeLessThan(2.1)
  })
})

describe('Glicko-2', () => {
  test("Glickman's worked example (glicko2.pdf)", () => {
    const r = glicko2({ rating: 1500, deviation: 200, volatility: 0.06 }, [
      { opponent: { rating: 1400, deviation: 30, volatility: 0.06 }, score: 1 },
      { opponent: { rating: 1550, deviation: 100, volatility: 0.06 }, score: 0 },
      { opponent: { rating: 1700, deviation: 300, volatility: 0.06 }, score: 0 },
    ])
    expect(r.rating).toBeCloseTo(1464.06, 1)
    expect(r.deviation).toBeCloseTo(151.52, 1)
    expect(r.volatility).toBeCloseTo(0.06, 4) // the paper prints 0.05999 (rounded)
  })

  test('a large upset takes the other branch of the volatility search', () => {
    const r = glicko2({ rating: 1500, deviation: 50, volatility: 0.06 }, [
      { opponent: { rating: 2200, deviation: 50, volatility: 0.06 }, score: 1 },
    ])
    expect(r.rating).toBeGreaterThan(1500)
    expect(r.volatility).toBeGreaterThan(0.06)
  })

  test('a period without games only grows the deviation', () => {
    const r = glicko2(INITIAL_GLICKO, [])
    expect(r.rating).toBe(1500)
    expect(r.deviation).toBe(350)
    const settled = { rating: 1600, deviation: 60, volatility: 0.06 }
    expect(glicko2(settled, []).deviation).toBeGreaterThan(60)
  })

  test('inactivity inflates deviation, capped at the initial value', () => {
    const p = { rating: 1600, deviation: 60, volatility: 0.06 }
    expect(inflateDeviation(p, 0)).toBe(p)
    expect(inflateDeviation(p, 12).deviation).toBeGreaterThan(inflateDeviation(p, 1).deviation)
    expect(inflateDeviation(p, 100_000).deviation).toBe(350)
    expect(idlePeriods(null, day(100))).toBe(0)
    expect(idlePeriods(day(0), day(95))).toBe(3)
    expect(idlePeriods(day(10), day(0))).toBe(0)
  })

  test('rateMatch is symmetric and zero-sum for equal teams', () => {
    const a = { ...INITIAL_GLICKO, lastRatedAt: null }
    const win = rateMatch(a, a, 3, 1, day(0))
    expect(win.host.rating - 1500).toBeCloseTo(1500 - win.guest.rating, 6)
    expect(win.host.rating).toBeGreaterThan(1600)
    const draw = rateMatch(a, a, 2, 2, day(0))
    expect(draw.host.rating).toBeCloseTo(1500, 6)
    const loss = rateMatch(a, a, 0, 1, day(0))
    expect(loss.host.rating).toBeLessThan(1500)
  })

  test('level bands and provisional flag', () => {
    expect([1200, 1400, 1500, 1600, 1800].map(levelBand)).toEqual([1, 2, 3, 4, 5])
    expect(isProvisionalLevel(350, 0)).toBe(true)
    expect(isProvisionalLevel(80, 3)).toBe(true)
    expect(isProvisionalLevel(80, 10)).toBe(false)
  })
})
