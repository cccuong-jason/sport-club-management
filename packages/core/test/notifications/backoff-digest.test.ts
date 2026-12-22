import { DeliveryErrorCode, ExternalChannelKind } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_RATE_LIMITS,
  DEFAULT_RETRY_POLICIES,
  decideDigest,
  decodeInboxCursor as decodeCursor,
  DIGEST_MAX_ITEMS,
  encodeInboxCursor as encodeCursor,
  isPermanentFailure,
  jitterFor,
  nextDeliveryStep,
  retryDelayMs,
  windowEnd,
  windowStart,
  type DigestCandidate,
  type RetryPolicy,
  type SendOutcome,
} from '../../src/notifications/domain'

const policy: RetryPolicy = { baseMs: 1000, capMs: 60_000, maxAttempts: 5 }
const now = new Date('2027-03-01T03:00:00Z')

describe('retry delays', () => {
  test('exponential with equal jitter, capped', () => {
    expect(retryDelayMs(1, policy, 0)).toBe(500)
    expect(retryDelayMs(1, policy, 0.999999)).toBe(1000)
    expect(retryDelayMs(2, policy, 0)).toBe(1000)
    expect(retryDelayMs(3, policy, 0.5)).toBe(3000)
    expect(retryDelayMs(10, policy, 0)).toBe(30_000)
    expect(retryDelayMs(10, policy, 0.999999)).toBe(60_000)
    expect(retryDelayMs(1000, policy, 0.5)).toBe(45_000) // huge attempt numbers do not overflow
  })

  test('jitter outside [0, 1) is clamped; attempts below 1 are refused', () => {
    expect(retryDelayMs(1, policy, -3)).toBe(500)
    expect(retryDelayMs(1, policy, 7)).toBe(1000)
    expect(() => retryDelayMs(0, policy, 0)).toThrow(RangeError)
    expect(() => retryDelayMs(1.5, policy, 0)).toThrow(RangeError)
  })

  test('property: within [d/2, d], never above the cap, monotonic in the attempt number', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        (n, j) => {
          const d = retryDelayMs(n, policy, j)
          const exp = Math.min(policy.capMs, policy.baseMs * 2 ** (n - 1))
          expect(d).toBeGreaterThanOrEqual(Math.floor(exp / 2))
          expect(d).toBeLessThanOrEqual(exp)
          expect(retryDelayMs(n + 1, policy, 0)).toBeGreaterThanOrEqual(retryDelayMs(n, policy, 0))
        },
      ),
    )
  })

  test('jitter is deterministic per delivery and attempt, in [0, 1)', () => {
    expect(jitterFor('a', 1)).toBe(jitterFor('a', 1))
    expect(jitterFor('a', 1)).not.toBe(jitterFor('a', 2))
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 100 }), (id, n) => {
        const j = jitterFor(id, n)
        expect(j).toBeGreaterThanOrEqual(0)
        expect(j).toBeLessThan(1)
      }),
    )
  })

  test('every channel has a sane default policy and rate limit', () => {
    for (const c of ExternalChannelKind.options) {
      const p = DEFAULT_RETRY_POLICIES[c]
      expect(p.baseMs).toBeGreaterThan(0)
      expect(p.capMs).toBeGreaterThanOrEqual(p.baseMs)
      expect(p.maxAttempts).toBeGreaterThanOrEqual(2)
      expect(DEFAULT_RATE_LIMITS[c].limit).toBeGreaterThan(0)
    }
  })
})

describe('failure classification', () => {
  test('permanent codes', () => {
    const permanent = DeliveryErrorCode.options.filter(isPermanentFailure).sort()
    expect(permanent).toEqual(
      [
        'channel_not_configured',
        'expired',
        'invalid_address',
        'no_address',
        'rejected',
        'retries_exhausted',
        'subscription_gone',
        'template_not_configured',
        // ADR 0030: an oversized push, a fallback that is not needed, and the SMS cost guards.
        'payload_too_large',
        'acknowledged',
        'primary_delivered',
        // ADR 0056: the member is not coming.
        'recipient_absent',
        'sms_user_cap',
        'sms_budget_exhausted',
      ].sort(),
    )
  })
})

describe('the next delivery state', () => {
  const step = (outcome: SendOutcome, attempt = 1, expiresAt: Date | null = null) =>
    nextDeliveryStep({ outcome, attempt, policy, now, jitter: 0, expiresAt })

  test('success is sent', () => {
    expect(step({ ok: true })).toEqual({ status: 'sent' })
    expect(step({ ok: true }, 99)).toEqual({ status: 'sent' })
  })

  test('a permanent failure fails at once, on any attempt', () => {
    expect(step({ ok: false, code: 'invalid_address' })).toEqual({
      status: 'failed',
      errorCode: 'invalid_address',
    })
  })

  test('a retryable failure is retried until the last attempt', () => {
    expect(step({ ok: false, code: 'timeout' }, 1)).toEqual({
      status: 'pending',
      errorCode: 'timeout',
      nextAttemptAt: new Date(now.getTime() + 500),
    })
    expect(step({ ok: false, code: 'timeout' }, 4).status).toBe('pending')
    expect(step({ ok: false, code: 'timeout' }, 5)).toEqual({
      status: 'failed',
      errorCode: 'retries_exhausted',
    })
  })

  test('Retry-After wins when longer, but never beyond the cap; negative hints are ignored', () => {
    expect(step({ ok: false, code: 'rate_limited', retryAfterMs: 20_000 })).toMatchObject({
      nextAttemptAt: new Date(now.getTime() + 20_000),
    })
    expect(step({ ok: false, code: 'rate_limited', retryAfterMs: 10 ** 9 })).toMatchObject({
      nextAttemptAt: new Date(now.getTime() + policy.capMs),
    })
    expect(step({ ok: false, code: 'rate_limited', retryAfterMs: -5 })).toMatchObject({
      nextAttemptAt: new Date(now.getTime() + 500),
    })
  })

  test('a retry that would land at or after expiry fails as expired', () => {
    expect(step({ ok: false, code: 'timeout' }, 1, new Date(now.getTime() + 500))).toEqual({
      status: 'failed',
      errorCode: 'expired',
    })
    expect(step({ ok: false, code: 'timeout' }, 1, new Date(now.getTime() + 501)).status).toBe(
      'pending',
    )
  })

  const outcomes: fc.Arbitrary<SendOutcome> = fc.oneof(
    fc.constant<SendOutcome>({ ok: true }),
    fc.record({
      ok: fc.constant(false as const),
      code: fc.constantFrom(...DeliveryErrorCode.options),
      retryAfterMs: fc.option(fc.integer({ min: -1000, max: 10 ** 8 }), { nil: undefined }),
    }),
  )

  test('property: a delivery always ends (sent or failed) within maxAttempts, whatever happens', () => {
    fc.assert(
      fc.property(
        fc.array(outcomes, { minLength: policy.maxAttempts, maxLength: policy.maxAttempts }),
        (seq) => {
          let at = now
          for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
            const s = nextDeliveryStep({
              outcome: seq[attempt - 1]!,
              attempt,
              policy,
              now: at,
              jitter: 0.3,
            })
            if (s.status !== 'pending') {
              expect(['sent', 'failed']).toContain(s.status)
              return
            }
            expect(s.nextAttemptAt.getTime()).toBeGreaterThan(at.getTime())
            at = s.nextAttemptAt
          }
          throw new Error('still pending after maxAttempts')
        },
      ),
    )
  })
})

describe('rate windows', () => {
  test('fixed windows aligned to the epoch', () => {
    const t = new Date('2027-03-01T03:00:59.999Z')
    expect(windowStart(t, 60_000)).toEqual(new Date('2027-03-01T03:00:00Z'))
    expect(windowEnd(t, 60_000)).toEqual(new Date('2027-03-01T03:01:00Z'))
    expect(windowStart(new Date('2027-03-01T03:01:00Z'), 60_000)).toEqual(
      new Date('2027-03-01T03:01:00Z'),
    )
    expect(() => windowStart(t, 0)).toThrow(RangeError)
  })
})

describe('digests', () => {
  const c = (id: string, over: Partial<DigestCandidate> = {}): DigestCandidate => ({
    id,
    category: 'venues',
    digestible: true,
    ...over,
  })

  test('a lone update goes alone; so does anything not digestible', () => {
    expect(decideDigest(c('a'), [c('a')])).toEqual({ mode: 'single' })
    expect(decideDigest(c('a', { digestible: false }), [c('b'), c('c')])).toEqual({
      mode: 'single',
    })
    expect(decideDigest(c('a'), [c('b', { digestible: false })])).toEqual({ mode: 'single' })
  })

  test('two or more become a summary led by the lead, one category or mixed', () => {
    expect(decideDigest(c('a'), [c('a'), c('b')])).toEqual({
      mode: 'digest',
      memberIds: ['a', 'b'],
      messageKey: 'digest',
      params: { count: 2, category: 'venues' },
    })
    const mixed = decideDigest(c('a'), [c('b', { category: 'payments' })])
    expect(mixed).toMatchObject({ params: { count: 2, category: 'mixed' } })
  })

  test('a summary is capped', () => {
    const group = Array.from({ length: 80 }, (_, i) => c(`g${i}`))
    const d = decideDigest(c('lead'), group)
    expect(d.mode === 'digest' && d.memberIds.length).toBe(DIGEST_MAX_ITEMS)
    expect(d.mode === 'digest' && d.memberIds[0]).toBe('lead')
  })

  test('property: members are unique, include the lead, and count matches', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            digestible: fc.boolean(),
            category: fc.constantFrom('venues', 'payments'),
          }),
          {
            maxLength: 70,
          },
        ),
        (group) => {
          const lead = c('lead')
          const d = decideDigest(lead, group as DigestCandidate[])
          if (d.mode === 'single') return
          expect(new Set(d.memberIds).size).toBe(d.memberIds.length)
          expect(d.memberIds[0]).toBe('lead')
          expect(d.params.count).toBe(d.memberIds.length)
          expect(d.memberIds.length).toBeGreaterThanOrEqual(2)
        },
      ),
    )
  })
})

describe('cursors', () => {
  test('round trip', () => {
    const cur = {
      createdAt: new Date('2027-03-01T03:00:00.123Z'),
      id: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
    }
    expect(decodeCursor(encodeCursor(cur))).toEqual(cur)
  })

  test('anything else is null', () => {
    const enc = (s: string) => Buffer.from(s).toString('base64url')
    for (const bad of [
      '',
      'garbage!!',
      enc('2027-03-01T03:00:00.000Z'),
      enc('2027-03-01T03:00:00.000Z|not-a-uuid'),
      enc('yesterday|01a23ce4-7997-7154-b723-ca97fa14a9b7'),
      enc('2027-03-01T03:00:00Z|01a23ce4-7997-7154-b723-ca97fa14a9b7'), // not canonical ISO
      enc('2027-03-01T03:00:00.000Z|01a23ce4-7997-7154-b723-ca97fa14a9b7|x'),
    ]) {
      expect(decodeCursor(bad)).toBeNull()
    }
  })

  test('property: any date and uuid round trip', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date(0), max: new Date('2100-01-01'), noInvalidDate: true }),
        fc.uuid(),
        (d, id) => {
          expect(decodeCursor(encodeCursor({ createdAt: d, id }))).toEqual({ createdAt: d, id })
        },
      ),
    )
  })
})
