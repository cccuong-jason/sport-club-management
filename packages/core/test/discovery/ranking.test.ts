import { VenueStatus } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_DISCOVERY_CONFIG,
  distancePart,
  freshnessPart,
  rankVenue,
  TRUST_RANK,
  trustPart,
  type VenueRankInput,
} from '../../src/discovery/domain'

const NOW = new Date('2026-12-01T12:00:00Z')
const DAY = 86_400_000
const cfg = DEFAULT_DISCOVERY_CONFIG.venue

const base: VenueRankInput = {
  distanceM: 1000,
  status: 'unverified',
  confidence: 0.5,
  freshAt: new Date(NOW.getTime() - 30 * DAY),
  completeness: 0.5,
}

const status = fc.constantFrom(...VenueStatus.options)
const input = fc.record({
  distanceM: fc.double({ min: 0, max: 50_000, noNaN: true }),
  status,
  confidence: fc.double({ min: 0, max: 1, noNaN: true }),
  freshAt: fc.option(
    fc.integer({ min: -1000, max: 3000 }).map((d) => new Date(NOW.getTime() - d * DAY)),
    {
      nil: null,
    },
  ),
  completeness: fc.double({ min: 0, max: 1, noNaN: true }),
})

describe('parts', () => {
  test('distance: 1 at the point, 0.5 at the half distance, negative treated as 0', () => {
    expect(distancePart(0, 2000)).toBe(1)
    expect(distancePart(2000, 2000)).toBe(0.5)
    expect(distancePart(-5, 2000)).toBe(1)
    expect(distancePart(1e9, 2000)).toBeLessThan(1e-5)
  })

  test('trust: status weight mixed with confidence, clamped', () => {
    expect(trustPart('verified', 1, cfg)).toBe(1)
    expect(trustPart('possibly_closed', 0, cfg)).toBe(0)
    expect(trustPart('unverified', 0.5, cfg)).toBeCloseTo(0.4 * 0.6 + 0.5 * 0.4, 12)
    expect(trustPart('verified', 7, cfg)).toBe(1)
    expect(trustPart('verified', Number.NaN, cfg)).toBeCloseTo(0.6, 12)
  })

  test('freshness: 1 now or in the future, halves per half-life, 0 when never confirmed', () => {
    expect(freshnessPart(NOW, NOW, 90)).toBe(1)
    expect(freshnessPart(new Date(NOW.getTime() + DAY), NOW, 90)).toBe(1)
    expect(freshnessPart(new Date(NOW.getTime() - 90 * DAY), NOW, 90)).toBeCloseTo(0.5, 12)
    expect(freshnessPart(null, NOW, 90)).toBe(0)
  })
})

describe('rankVenue', () => {
  test('weights sum to 1', () => {
    const w = cfg.weights
    expect(w.distance + w.trust + w.freshness + w.completeness).toBeCloseTo(1, 12)
  })

  test('a perfect venue scores 1, a worthless one close to 0', () => {
    expect(
      rankVenue(
        { distanceM: 0, status: 'verified', confidence: 1, freshAt: NOW, completeness: 1 },
        NOW,
      ).score,
    ).toBeCloseTo(1, 12)
    expect(
      rankVenue(
        {
          distanceM: 1e12,
          status: 'possibly_closed',
          confidence: 0,
          freshAt: null,
          completeness: 0,
        },
        NOW,
      ).score,
    ).toBeLessThan(1e-6)
  })

  test('uses the default config when none is given and returns every part', () => {
    const r = rankVenue(base, NOW)
    expect(r).toEqual(rankVenue(base, NOW, cfg))
    expect(Object.keys(r).sort()).toEqual([
      'completeness',
      'distance',
      'freshness',
      'score',
      'trust',
    ])
  })

  test('non-finite inputs never escape 0..1', () => {
    const r = rankVenue(
      { ...base, completeness: Number.POSITIVE_INFINITY, confidence: Number.NaN },
      NOW,
    )
    expect(r.completeness).toBe(0)
    expect(r.score).toBeGreaterThanOrEqual(0)
    expect(r.score).toBeLessThanOrEqual(1)
  })

  test('property: score and parts stay in 0..1', () => {
    fc.assert(
      fc.property(input, (v) => {
        const r = rankVenue(v, NOW)
        for (const x of Object.values(r)) {
          expect(x).toBeGreaterThanOrEqual(0)
          expect(x).toBeLessThanOrEqual(1)
        }
      }),
    )
  })

  test('property: closer is never worse, all else equal', () => {
    fc.assert(
      fc.property(input, fc.double({ min: 0, max: 50_000, noNaN: true }), (v, closer) => {
        const near = Math.min(closer, v.distanceM)
        expect(rankVenue({ ...v, distanceM: near }, NOW).score).toBeGreaterThanOrEqual(
          rankVenue(v, NOW).score,
        )
      }),
    )
  })

  test('property: more trusted (status or confidence) is never worse', () => {
    fc.assert(
      fc.property(input, status, fc.double({ min: 0, max: 1, noNaN: true }), (v, other, conf) => {
        const s =
          TRUST_RANK[other] >= TRUST_RANK[v.status] &&
          cfg.statusWeight[other] >= cfg.statusWeight[v.status]
            ? other
            : v.status
        const c = Math.max(conf, v.confidence)
        expect(rankVenue({ ...v, status: s, confidence: c }, NOW).score).toBeGreaterThanOrEqual(
          rankVenue(v, NOW).score,
        )
      }),
    )
  })

  test('the status weights follow the trust order', () => {
    const ordered = [...VenueStatus.options].sort((a, b) => TRUST_RANK[a] - TRUST_RANK[b])
    for (let i = 1; i < ordered.length; i++) {
      expect(cfg.statusWeight[ordered[i]!]).toBeGreaterThanOrEqual(
        cfg.statusWeight[ordered[i - 1]!],
      )
    }
  })

  test('property: fresher and more complete are never worse', () => {
    fc.assert(
      fc.property(
        input,
        fc.integer({ min: 0, max: 3000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (v, days, more) => {
          const fresher = new Date(
            Math.max(v.freshAt?.getTime() ?? -Infinity, NOW.getTime() - days * DAY),
          )
          const complete = Math.max(v.completeness, more)
          expect(
            rankVenue({ ...v, freshAt: fresher, completeness: complete }, NOW).score,
          ).toBeGreaterThanOrEqual(rankVenue(v, NOW).score)
        },
      ),
    )
  })
})
