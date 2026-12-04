import { FeeSplitRule, MatchPostInput } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { feeShares } from '../src/matches/domain'

/*
 * Pitch fee split (ADR 0031): never result-based. Shares are integer VND, add up to the
 * fee, and depend only on the post's own terms.
 */

describe('feeShares', () => {
  test.each([
    ['split_even', 500_000, null, { host: 250_000, guest: 250_000 }],
    ['split_even', 500_001, null, { host: 250_001, guest: 250_000 }],
    ['split_even', 1, null, { host: 1, guest: 0 }],
    ['host_pays', 500_000, null, { host: 500_000, guest: 0 }],
    ['guest_pays', 500_000, null, { host: 0, guest: 500_000 }],
    ['custom', 600_000, { host: 400_000, guest: 200_000 }, { host: 400_000, guest: 200_000 }],
    ['custom', 600_000, { host: 0, guest: 600_000 }, { host: 0, guest: 600_000 }],
    ['custom', 600_000, { host: 600_000, guest: 0 }, { host: 600_000, guest: 0 }],
  ] as const)('%s %d %o', (rule, fee, custom, expected) => {
    expect(feeShares(rule, fee, custom)).toEqual(expected)
  })

  test('no pitch fee, no split, whatever the rule', () => {
    for (const rule of FeeSplitRule.options) {
      expect(feeShares(rule, null, { host: 1, guest: 1 })).toBeNull()
    }
  })

  test('custom without shares, or with shares that do not add up, shows no split', () => {
    expect(feeShares('custom', 600_000, null)).toBeNull()
    expect(feeShares('custom', 600_000)).toBeNull()
    expect(feeShares('custom', 600_000, { host: 300_000, guest: 200_000 })).toBeNull()
  })

  test('shares of the other rules ignore stray custom values', () => {
    expect(feeShares('host_pays', 100, { host: 10, guest: 90 })).toEqual({ host: 100, guest: 0 })
  })

  test('the returned shares are a copy', () => {
    const custom = { host: 1, guest: 2 }
    const out = feeShares('custom', 3, custom)!
    out.host = 99
    expect(custom.host).toBe(1)
  })

  test('the result-based rule is gone from the contract', () => {
    expect(FeeSplitRule.options).toEqual(['split_even', 'host_pays', 'guest_pays', 'custom'])
    expect(FeeSplitRule.safeParse('loser_pays').success).toBe(false)
  })

  test('property: integer, non-negative shares that add up to the fee', () => {
    const rule = fc.constantFrom('split_even', 'host_pays', 'guest_pays') as fc.Arbitrary<
      'split_even' | 'host_pays' | 'guest_pays'
    >
    fc.assert(
      fc.property(rule, fc.integer({ min: 1, max: 1e12 }), (r, fee) => {
        const s = feeShares(r, fee)!
        return (
          Number.isInteger(s.host) &&
          Number.isInteger(s.guest) &&
          s.host >= 0 &&
          s.guest >= 0 &&
          s.host + s.guest === fee
        )
      }),
    )
  })

  test('property: split_even differs by at most one dong, the host carries it', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e12 }), (fee) => {
        const s = feeShares('split_even', fee)!
        return s.host - s.guest === fee % 2
      }),
    )
  })

  test('property: custom shares are returned as agreed', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 0, max: 1e9 }), (h, g) => {
        fc.pre(h + g > 0)
        expect(feeShares('custom', h + g, { host: h, guest: g })).toEqual({ host: h, guest: g })
      }),
    )
  })
})

describe('MatchPostInput fee terms', () => {
  const base = {
    venueName: 'Pitch 9',
    startsAt: '2027-09-01T12:00:00Z',
    endsAt: '2027-09-01T13:30:00Z',
    pitchType: 'seven_a_side',
    levelMin: 1,
    levelMax: 5,
    depositAmount: 0,
  } as const
  const issues = (v: unknown) => {
    const r = MatchPostInput.safeParse(v)
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'))
  }

  test('loser_pays is refused', () => {
    expect(issues({ ...base, feeSplit: 'loser_pays', pitchFee: 500_000 })).toEqual(['feeSplit'])
  })

  test('custom needs shares that add up to the fee', () => {
    expect(
      issues({
        ...base,
        feeSplit: 'custom',
        pitchFee: 600_000,
        customFeeShares: { host: 400_000, guest: 200_000 },
      }),
    ).toEqual([])
    expect(issues({ ...base, feeSplit: 'custom', pitchFee: 600_000 })).toEqual(['customFeeShares'])
    expect(
      issues({
        ...base,
        feeSplit: 'custom',
        pitchFee: 600_000,
        customFeeShares: { host: 400_000, guest: 100_000 },
      }),
    ).toEqual(['customFeeShares'])
    expect(issues({ ...base, feeSplit: 'custom', customFeeShares: { host: 1, guest: 1 } })).toEqual(
      ['customFeeShares'],
    )
  })

  test('shares are only for custom', () => {
    expect(
      issues({
        ...base,
        feeSplit: 'split_even',
        pitchFee: 600_000,
        customFeeShares: { host: 300_000, guest: 300_000 },
      }),
    ).toEqual(['customFeeShares'])
    expect(
      issues({ ...base, feeSplit: 'split_even', pitchFee: 600_000, customFeeShares: null }),
    ).toEqual([])
  })

  test('shares are integer VND, never negative', () => {
    expect(
      issues({
        ...base,
        feeSplit: 'custom',
        pitchFee: 600_000,
        customFeeShares: { host: 700_000, guest: -100_000 },
      }),
    ).toContain('customFeeShares.guest')
    expect(
      issues({
        ...base,
        feeSplit: 'custom',
        pitchFee: 3,
        customFeeShares: { host: 1.5, guest: 1.5 },
      }),
    ).toContain('customFeeShares.host')
  })
})
