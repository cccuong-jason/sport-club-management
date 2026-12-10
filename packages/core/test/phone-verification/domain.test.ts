import fc from 'fast-check'
import { PhoneVerificationProblemCode } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  DEFAULT_PHONE_VERIFICATION_CONFIG as CFG,
  generatePhoneCode,
  MIN_PHONE_SECRET_LENGTH,
  phoneAttemptRefusal,
  phoneCodeExpiresAt,
  phoneCodeHasher,
  phoneIssueDecision,
  phoneProblemClass,
  phoneResendAvailableAt,
  PhoneVerificationConfig,
  PhoneVerificationError,
  phoneVerificationRemaining,
  type PendingPhoneVerification,
} from '../../src/phone-verification'

const T0 = new Date('2027-06-01T12:00:00Z')
const sec = (s: number) => new Date(T0.getTime() + s * 1000)
const PHONE = '+84961234567'
const SECRET = 's'.repeat(MIN_PHONE_SECRET_LENGTH)

const pending = (over: Partial<PendingPhoneVerification> = {}): PendingPhoneVerification => ({
  phoneE164: PHONE,
  expiresAt: sec(600),
  attempts: 0,
  sends: 1,
  lastSentAt: T0,
  ...over,
})

describe('config', () => {
  test('defaults: 10 min codes, 5 tries, 60 s cooldown, 5 sends, flag on', () => {
    expect(CFG).toMatchObject({
      codeTtlMinutes: 10,
      maxAttemptsPerCode: 5,
      resendCooldownSeconds: 60,
      maxSendsPerVerification: 5,
      maxSendsPerUserPerDay: 8,
      requireVerifiedPhoneForDeposits: true,
    })
    expect(PhoneVerificationConfig.safeParse({ ...CFG, codeTtlMinutes: 0 }).success).toBe(false)
    expect(
      PhoneVerificationConfig.safeParse({
        ...CFG,
        limits: { ...CFG.limits, perIp: { limit: 1, windowMs: 999 } },
      }).success,
    ).toBe(false)
  })
})

describe('phoneIssueDecision', () => {
  test('a first code', () => {
    expect(phoneIssueDecision(null, PHONE, 0, T0)).toEqual({ kind: 'new' })
  })
  test('the daily cap per user comes first', () => {
    expect(phoneIssueDecision(null, PHONE, CFG.maxSendsPerUserPerDay, T0)).toEqual({
      kind: 'refused',
      code: 'phone_verification_rate_limited',
    })
  })
  test('cooldown since the last code, whatever the number', () => {
    expect(phoneIssueDecision(pending(), PHONE, 1, sec(59))).toEqual({
      kind: 'refused',
      code: 'phone_resend_cooldown',
      retryAfterMs: 1000,
    })
    expect(phoneIssueDecision(pending(), '+84901234567', 1, sec(30))).toMatchObject({
      code: 'phone_resend_cooldown',
    })
  })
  test('after the cooldown: resend to the same number, a new verification for another', () => {
    expect(phoneIssueDecision(pending(), PHONE, 1, sec(60))).toEqual({ kind: 'resend' })
    expect(phoneIssueDecision(pending(), '+84901234567', 1, sec(60))).toEqual({ kind: 'new' })
  })
  test('resends are capped per verification', () => {
    expect(
      phoneIssueDecision(pending({ sends: CFG.maxSendsPerVerification }), PHONE, 5, sec(60)),
    ).toEqual({ kind: 'refused', code: 'phone_verification_rate_limited' })
  })
})

describe('phoneAttemptRefusal', () => {
  test('nothing pending, exhausted, expired, or fine', () => {
    expect(phoneAttemptRefusal(null, T0)).toBe('phone_verification_not_pending')
    expect(phoneAttemptRefusal(pending({ attempts: 5 }), T0)).toBe('phone_code_attempts_exhausted')
    expect(phoneAttemptRefusal(pending(), sec(600))).toBe('phone_code_expired')
    expect(phoneAttemptRefusal(pending({ attempts: 4 }), sec(599))).toBeNull()
  })
})

describe('times and what is left', () => {
  test('expiry, resend time, remaining tries and sends', () => {
    expect(phoneCodeExpiresAt(T0)).toEqual(sec(600))
    expect(phoneResendAvailableAt(T0)).toEqual(sec(60))
    expect(phoneVerificationRemaining(pending({ attempts: 2, sends: 3 }))).toEqual({
      attemptsLeft: 3,
      sendsLeft: 2,
    })
    expect(phoneVerificationRemaining(pending({ attempts: 9, sends: 9 }))).toEqual({
      attemptsLeft: 0,
      sendsLeft: 0,
    })
  })
})

describe('codes', () => {
  test('six digits, zero-padded', () => {
    for (let i = 0; i < 200; i++) expect(generatePhoneCode()).toMatch(/^\d{6}$/)
  })

  test('the hasher needs a long secret', () => {
    for (const s of [undefined, '', 'x'.repeat(MIN_PHONE_SECRET_LENGTH - 1)]) {
      expect(() => phoneCodeHasher(s)).toThrow(PhoneVerificationError)
    }
    try {
      phoneCodeHasher('short')
    } catch (e) {
      expect(e).toMatchObject({
        problemCode: 'phone_verification_not_configured',
        code: 'unavailable',
      })
    }
  })

  test('hash: 64 hex, bound to the verification, the number and the secret', () => {
    const h = phoneCodeHasher(SECRET)
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
    const stored = h.hash(id, PHONE, '123456')
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
    expect(h.matches(id, PHONE, '123456', stored)).toBe(true)
    expect(h.matches(id, PHONE, '123457', stored)).toBe(false)
    expect(h.matches(id, '+84901234567', '123456', stored)).toBe(false)
    expect(h.matches('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c', PHONE, '123456', stored)).toBe(false)
    expect(phoneCodeHasher('t'.repeat(40)).matches(id, PHONE, '123456', stored)).toBe(false)
    // A malformed stored hash never matches (and never throws).
    expect(h.matches(id, PHONE, '123456', 'abc')).toBe(false)
  })

  test('property: only the exact code matches', () => {
    const h = phoneCodeHasher(SECRET)
    const code = fc.integer({ min: 0, max: 999_999 }).map((n) => String(n).padStart(6, '0'))
    fc.assert(
      fc.property(code, code, (a, b) => {
        const stored = h.hash('id', PHONE, a)
        expect(h.matches('id', PHONE, b, stored)).toBe(a === b)
      }),
      { numRuns: 300 },
    )
  })
})

describe('errors', () => {
  test('every problem code has a class; waits carry Retry-After', () => {
    for (const code of PhoneVerificationProblemCode.options) {
      const e = new PhoneVerificationError(code)
      expect(e.code).toBe(phoneProblemClass(code))
      expect(e.retryAfterMs).toBeNull()
      expect(e.message).toBe(code)
    }
    expect(new PhoneVerificationError('phone_resend_cooldown', 5000)).toMatchObject({
      code: 'too_many_requests',
      retryAfterMs: 5000,
      name: 'PhoneVerificationError',
    })
    expect(phoneProblemClass('phone_code_invalid')).toBe('validation_failed')
    expect(phoneProblemClass('phone_in_use')).toBe('conflict')
  })

  test('property: a refusal is never a success (decisions are total)', () => {
    fc.assert(
      fc.property(
        fc.option(
          fc.record({
            attempts: fc.integer({ min: 0, max: 20 }),
            sends: fc.integer({ min: 1, max: 20 }),
            lastSentS: fc.integer({ min: -3600, max: 0 }),
            other: fc.boolean(),
          }),
          { nil: null },
        ),
        fc.integer({ min: 0, max: 20 }),
        (p, day) => {
          const pv = p
            ? pending({ attempts: p.attempts, sends: p.sends, lastSentAt: sec(p.lastSentS) })
            : null
          const d = phoneIssueDecision(pv, p?.other ? '+84901234567' : PHONE, day, T0)
          if (day >= CFG.maxSendsPerUserPerDay) expect(d.kind).toBe('refused')
          if (d.kind === 'resend') expect(pv!.sends).toBeLessThan(CFG.maxSendsPerVerification)
          if (d.kind !== 'refused' && pv) {
            expect(T0.getTime() - pv.lastSentAt.getTime()).toBeGreaterThanOrEqual(
              CFG.resendCooldownSeconds * 1000,
            )
          }
        },
      ),
    )
  })
})
