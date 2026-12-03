import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG as CFG,
  backoffDays,
  inquiryPriority,
  isWithinSendWindow,
  localHour,
  nextAttemptAt,
  nextSendWindowStart,
  replyDueAt,
  type InquirySignals,
} from '../../src/venue-verification/domain'

const DAY = 86_400_000
const T = new Date('2026-12-03T05:00:00Z') // 12:00 in Ho Chi Minh City

describe('SLA', () => {
  test('reply deadline is N days after sending', () => {
    expect(replyDueAt(T).getTime() - T.getTime()).toBe(3 * DAY)
    const cfg = { ...CFG, inquiry: { ...CFG.inquiry, replySlaDays: 1 } }
    expect(replyDueAt(T, cfg).getTime() - T.getTime()).toBe(DAY)
  })

  test('backoff doubles from the base and is capped', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffDays(n))).toEqual([2, 4, 8, 14, 14])
    expect(backoffDays(0)).toBe(2)
    expect(backoffDays(-3)).toBe(2)
    expect(backoffDays(2.9)).toBe(4)
  })

  test('next attempt until the last one, then null', () => {
    expect(nextAttemptAt(T, 1)!.getTime() - T.getTime()).toBe(2 * DAY)
    expect(nextAttemptAt(T, 2)!.getTime() - T.getTime()).toBe(4 * DAY)
    expect(nextAttemptAt(T, 3)).toBeNull()
    expect(nextAttemptAt(T, 4)).toBeNull()
    const one = { ...CFG, inquiry: { ...CFG.inquiry, maxAttempts: 1 } }
    expect(nextAttemptAt(T, 1, one)).toBeNull()
  })

  test('property: backoff is positive, monotonic and capped', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (n) => {
        expect(backoffDays(n)).toBeGreaterThan(0)
        expect(backoffDays(n)).toBeLessThanOrEqual(CFG.inquiry.backoffMaxDays)
        expect(backoffDays(n + 1)).toBeGreaterThanOrEqual(backoffDays(n))
      }),
    )
  })
})

describe('send window (Asia/Ho_Chi_Minh, UTC+7)', () => {
  test('local hour', () => {
    expect(localHour(new Date('2026-12-03T00:00:00Z'))).toBe(7)
    expect(localHour(new Date('2026-12-03T17:00:00Z'))).toBe(0)
    expect(localHour(new Date('2026-12-03T16:59:59Z'))).toBe(23)
  })

  test('boundaries: 08:00 local is in, 20:00 local is out', () => {
    expect(isWithinSendWindow(new Date('2026-12-03T00:59:59.999Z'))).toBe(false) // 07:59:59
    expect(isWithinSendWindow(new Date('2026-12-03T01:00:00Z'))).toBe(true) // 08:00
    expect(isWithinSendWindow(new Date('2026-12-03T12:59:59.999Z'))).toBe(true) // 19:59:59
    expect(isWithinSendWindow(new Date('2026-12-03T13:00:00Z'))).toBe(false) // 20:00
  })

  test('next window start', () => {
    const inside = new Date('2026-12-03T05:00:00Z')
    expect(nextSendWindowStart(inside)).toEqual(inside)
    // 21:00 local -> 08:00 local next day
    expect(nextSendWindowStart(new Date('2026-12-03T14:00:00Z')).toISOString()).toBe(
      '2026-12-04T01:00:00.000Z',
    )
    // 03:00 local (20:00Z previous UTC day) -> 08:00 local same local day
    expect(nextSendWindowStart(new Date('2026-12-02T20:00:00Z')).toISOString()).toBe(
      '2026-12-03T01:00:00.000Z',
    )
    // New Year's Eve crossing month and year
    expect(nextSendWindowStart(new Date('2026-12-31T15:30:00Z')).toISOString()).toBe(
      '2027-01-01T01:00:00.000Z',
    )
  })

  test('property: next window start is inside the window, not before, within a day', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2020-01-01'), max: new Date('2035-01-01'), noInvalidDate: true }),
        (d) => {
          const n = nextSendWindowStart(d)
          expect(n.getTime()).toBeGreaterThanOrEqual(d.getTime())
          expect(n.getTime() - d.getTime()).toBeLessThan(DAY)
          expect(isWithinSendWindow(n)).toBe(true)
        },
      ),
    )
  })
})

describe('inquiry priority', () => {
  const base: InquirySignals = {
    demandWeight: 1,
    confidence: 0.5,
    daysSinceVerified: null,
    conflictingFacts: 0,
    openReports: 0,
  }

  test('examples', () => {
    expect(inquiryPriority(base)).toBe(0.5)
    expect(inquiryPriority({ ...base, daysSinceVerified: 0 })).toBe(0.25)
    expect(inquiryPriority({ ...base, daysSinceVerified: 45 })).toBe(0.375)
    expect(inquiryPriority({ ...base, daysSinceVerified: 9000 })).toBe(0.5)
    expect(inquiryPriority({ ...base, conflictingFacts: 1 })).toBe(0.75)
    expect(inquiryPriority({ ...base, conflictingFacts: 5 })).toBe(1)
    expect(inquiryPriority({ ...base, openReports: 3 })).toBe(1)
    expect(inquiryPriority({ ...base, demandWeight: 4 })).toBe(2)
    expect(inquiryPriority({ ...base, confidence: 1 })).toBe(0)
  })

  test('degenerate inputs never produce NaN or negatives', () => {
    expect(inquiryPriority({ ...base, demandWeight: 0 })).toBe(0)
    expect(inquiryPriority({ ...base, demandWeight: -3 })).toBe(0)
    expect(inquiryPriority({ ...base, demandWeight: Number.NaN })).toBe(0)
    expect(inquiryPriority({ ...base, confidence: Number.NaN })).toBe(1) // unknown = fully uncertain
    expect(inquiryPriority({ ...base, confidence: -1 })).toBe(1)
    expect(inquiryPriority({ ...base, confidence: 2 })).toBe(0)
    expect(inquiryPriority({ ...base, daysSinceVerified: -10 })).toBe(0.25)
    expect(inquiryPriority({ ...base, conflictingFacts: -1, openReports: -1 })).toBe(0.5)
  })

  const signals = fc.record({
    demandWeight: fc.double({ min: 0, max: 1000, noNaN: true }),
    confidence: fc.double({ min: 0, max: 1, noNaN: true }),
    daysSinceVerified: fc.option(fc.double({ min: 0, max: 5000, noNaN: true }), { nil: null }),
    conflictingFacts: fc.integer({ min: 0, max: 20 }),
    openReports: fc.integer({ min: 0, max: 20 }),
  })

  test('property: non-negative and bounded by demand x (1 + weights)', () => {
    fc.assert(
      fc.property(signals, (s) => {
        const p = inquiryPriority(s)
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(s.demandWeight * 2 + 1e-4)
      }),
    )
  })

  test('property: monotonic in each signal', () => {
    fc.assert(
      fc.property(signals, fc.double({ min: 0, max: 1, noNaN: true }), (s, d) => {
        const p = inquiryPriority(s)
        const eps = 1e-4 // rounding to 4 decimals
        expect(inquiryPriority({ ...s, demandWeight: s.demandWeight + d })).toBeGreaterThanOrEqual(
          p - eps,
        )
        expect(
          inquiryPriority({ ...s, confidence: Math.min(1, s.confidence + d) }),
        ).toBeLessThanOrEqual(p + eps)
        expect(
          inquiryPriority({ ...s, conflictingFacts: s.conflictingFacts + 1 }),
        ).toBeGreaterThanOrEqual(p - eps)
        expect(inquiryPriority({ ...s, openReports: s.openReports + 1 })).toBeGreaterThanOrEqual(
          p - eps,
        )
        expect(inquiryPriority({ ...s, daysSinceVerified: null })).toBeGreaterThanOrEqual(p - eps)
        if (s.daysSinceVerified !== null) {
          expect(
            inquiryPriority({ ...s, daysSinceVerified: s.daysSinceVerified + d * 100 }),
          ).toBeGreaterThanOrEqual(p - eps)
        }
      }),
    )
  })
})
