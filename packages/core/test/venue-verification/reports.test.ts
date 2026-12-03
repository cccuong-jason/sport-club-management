import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG as CFG,
  REPORT_FIELD,
  accountAgeDays,
  accountAgeFactor,
  isBurst,
  judgeReport,
  reliabilityScore,
  reportDecision,
  reportObservation,
  reportRefusal,
  reportWeight,
} from '../../src/venue-verification/domain'

const NOW = new Date('2026-12-03T05:00:00Z')
const H = 3_600_000
const DAY = 86_400_000

const price = (amountVnd: number, from = '17:00', to = '22:00') => ({
  pitchType: '7' as const,
  dayType: 'weekday' as const,
  from,
  to,
  amountVnd,
  unit: 'hour' as const,
})
const priceKey = (from = '17:00', to = '22:00') => `7|weekday|${from}-${to}`

describe('weights', () => {
  test('field per kind', () => {
    expect(REPORT_FIELD).toEqual({
      closed: 'status',
      wrong_price: 'price',
      wrong_phone: 'phone',
      wrong_pitch_type: 'pitch_types',
    })
  })

  test('account age', () => {
    expect(accountAgeDays(new Date(NOW.getTime() - 10 * DAY), NOW)).toBe(10)
    expect(accountAgeDays(new Date(NOW.getTime() + DAY), NOW)).toBe(0)
  })

  test('age factor: floored, linear, capped at 30 days', () => {
    expect(accountAgeFactor(0)).toBe(CFG.report.minAgeFactor)
    expect(accountAgeFactor(1)).toBe(CFG.report.minAgeFactor) // 1/30 < 0.05
    expect(accountAgeFactor(15)).toBe(0.5)
    expect(accountAgeFactor(30)).toBe(1)
    expect(accountAgeFactor(3000)).toBe(1)
    expect(accountAgeFactor(Number.NaN)).toBe(CFG.report.minAgeFactor)
  })

  test('reliability: Beta(2,2) posterior mean', () => {
    expect(reliabilityScore({ confirmed: 0, refuted: 0 })).toBe(0.5)
    expect(reliabilityScore({ confirmed: 6, refuted: 0 })).toBe(0.8)
    expect(reliabilityScore({ confirmed: 0, refuted: 6 })).toBe(0.2)
    expect(reliabilityScore({ confirmed: -5, refuted: -5 })).toBe(0.5)
  })

  test('weight = age factor x reliability', () => {
    expect(reportWeight(30, 0.5)).toBe(0.5)
    expect(reportWeight(15, 0.8)).toBe(0.4)
    expect(reportWeight(0, 1)).toBe(0.05)
    expect(reportWeight(30, 7)).toBe(1)
    expect(reportWeight(30, -1)).toBe(0)
  })

  test('property: weight in [0,1], monotonic in age and reliability', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 400, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 50, noNaN: true }),
        (age, rel, d) => {
          const w = reportWeight(age, rel)
          expect(w).toBeGreaterThanOrEqual(0)
          expect(w).toBeLessThanOrEqual(1)
          expect(reportWeight(age + d, rel)).toBeGreaterThanOrEqual(w - 1e-4)
          expect(reportWeight(age, Math.min(1, rel + d / 50))).toBeGreaterThanOrEqual(w - 1e-4)
        },
      ),
    )
  })

  test('property: confirmations never lower reliability, refutations never raise it', () => {
    fc.assert(
      fc.property(fc.nat(100), fc.nat(100), (c, r) => {
        const s = reliabilityScore({ confirmed: c, refuted: r })
        expect(s).toBeGreaterThan(0)
        expect(s).toBeLessThan(1)
        expect(reliabilityScore({ confirmed: c + 1, refuted: r })).toBeGreaterThan(s)
        expect(reliabilityScore({ confirmed: c, refuted: r + 1 })).toBeLessThan(s)
      }),
    )
  })
})

describe('burst detection', () => {
  const at = (hoursAgo: number, age = 1) => ({
    accountAgeDays: age,
    createdAt: new Date(NOW.getTime() - hoursAgo * H),
  })

  test('threshold reports from new accounts inside the window', () => {
    expect(isBurst([at(1), at(2)], NOW)).toBe(false)
    expect(isBurst([at(1), at(2), at(0)], NOW)).toBe(true)
  })
  test('old accounts do not count; age exactly newAccountDays is old', () => {
    expect(isBurst([at(1, 30), at(2, 30), at(0, 30)], NOW)).toBe(false)
    expect(isBurst([at(1, 7), at(2, 7), at(0, 6.99)], NOW)).toBe(false)
  })
  test('window start is exclusive, future reports ignored', () => {
    expect(isBurst([at(24), at(2), at(0)], NOW)).toBe(false)
    expect(isBurst([at(23.99), at(2), at(0)], NOW)).toBe(true)
    expect(isBurst([at(-1), at(2), at(0)], NOW)).toBe(false)
  })
  test('empty', () => expect(isBurst([], NOW)).toBe(false))
  test('property: adding a report never ends a burst', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            h: fc.double({ min: 0, max: 48, noNaN: true }),
            age: fc.double({ min: 0, max: 60, noNaN: true }),
          }),
          { maxLength: 10 },
        ),
        fc.record({
          h: fc.double({ min: 0, max: 48, noNaN: true }),
          age: fc.double({ min: 0, max: 60, noNaN: true }),
        }),
        (list, extra) => {
          const xs = list.map((x) => at(x.h, x.age))
          if (isBurst(xs, NOW)) expect(isBurst([...xs, at(extra.h, extra.age)], NOW)).toBe(true)
        },
      ),
    )
  })
})

describe('decision and refusals', () => {
  test('burst wins over reliability', () => {
    expect(reportDecision({ burst: true, reliability: 0.9 })).toEqual({
      status: 'pending_review',
      holdReason: 'burst',
    })
    expect(reportDecision({ burst: false, reliability: 0.2 })).toEqual({
      status: 'pending_review',
      holdReason: 'low_reliability',
    })
    expect(reportDecision({ burst: false, reliability: 0.25 })).toEqual({
      status: 'applied',
      holdReason: null,
    })
  })
  test('duplicate wins over rate limit; limit is exclusive', () => {
    expect(reportRefusal({ reportsLastDay: 0, duplicateInWindow: false })).toBeNull()
    expect(reportRefusal({ reportsLastDay: 9, duplicateInWindow: false })).toBeNull()
    expect(reportRefusal({ reportsLastDay: 10, duplicateInWindow: false })).toBe(
      'report_rate_limited',
    )
    expect(reportRefusal({ reportsLastDay: 10, duplicateInWindow: true })).toBe('report_duplicate')
  })
  test('observation only with a correction', () => {
    expect(reportObservation({ kind: 'closed', proposed: 'closed' })).toEqual({
      field: 'status',
      value: 'closed',
    })
    expect(reportObservation({ kind: 'wrong_price', proposed: null })).toBeNull()
    expect(reportObservation({ kind: 'wrong_phone' })).toBeNull()
    expect(reportObservation({ kind: 'wrong_pitch_type', proposed: ['5'] })).toEqual({
      field: 'pitch_types',
      value: ['5'],
    })
  })
})

describe('judging reports against ground truth', () => {
  test('nothing to judge without truth on the field', () => {
    expect(judgeReport({ kind: 'closed', proposed: 'closed', snapshot: [] }, [])).toBeNull()
    expect(
      judgeReport({ kind: 'closed', proposed: 'closed', snapshot: [] }, [
        { field: 'phone', value: '+84912345678' },
      ]),
    ).toBeNull()
  })
  test('closed', () => {
    const r = { kind: 'closed' as const, proposed: 'closed', snapshot: [] }
    expect(judgeReport(r, [{ field: 'status', value: 'closed' }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'status', value: 'temporarily_closed' }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'status', value: 'open' }])).toBe('refuted')
  })
  test('with a correction: agreement within tolerance confirms', () => {
    const r = { kind: 'wrong_price' as const, proposed: price(500_000), snapshot: [] }
    expect(judgeReport(r, [{ field: 'price', value: price(505_000) }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'price', value: price(800_000) }])).toBe('refuted')
    expect(judgeReport(r, [{ field: 'price', value: price(500_000, '06:00', '17:00') }])).toBeNull()
  })
  test('phones compare in E.164', () => {
    const r = { kind: 'wrong_phone' as const, proposed: '+84912345678', snapshot: [] }
    expect(judgeReport(r, [{ field: 'phone', value: '+84912345678' }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'phone', value: '+84999999999' }])).toBe('refuted')
  })
  test('bare "wrong": truth differing from the snapshot confirms', () => {
    const r = {
      kind: 'wrong_price' as const,
      proposed: null,
      snapshot: [{ factKey: priceKey(), value: price(500_000) }],
    }
    expect(judgeReport(r, [{ field: 'price', value: price(700_000) }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'price', value: price(500_000) }])).toBe('refuted')
    expect(judgeReport(r, [{ field: 'price', value: price(700_000, '06:00', '08:00') }])).toBeNull()
    expect(judgeReport({ ...r, snapshot: [] }, [{ field: 'price', value: price(1) }])).toBeNull()
  })
  test('pitch types compare as sets', () => {
    const r = { kind: 'wrong_pitch_type' as const, proposed: ['7', '5'], snapshot: [] }
    expect(judgeReport(r, [{ field: 'pitch_types', value: ['5', '7'] }])).toBe('confirmed')
    expect(judgeReport(r, [{ field: 'pitch_types', value: ['11'] }])).toBe('refuted')
    const bare = {
      kind: 'wrong_pitch_type' as const,
      proposed: undefined,
      snapshot: [{ factKey: '', value: ['5'] }],
    }
    expect(judgeReport(bare, [{ field: 'pitch_types', value: ['7'] }])).toBe('confirmed')
  })
})
