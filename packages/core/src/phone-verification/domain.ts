import type { PhoneVerificationProblemCode } from '@scm/contract'
import { z } from 'zod'

/*
 * Phone verification rules (ADR 0041), pure. The repository holds the row lock and the
 * code hash; these functions decide what is allowed and when.
 */

const Budget = z.object({
  limit: z.number().int().min(1).max(10_000),
  windowMs: z
    .number()
    .int()
    .min(1_000)
    .max(7 * 86_400_000),
})

/** Tunables of phone verification. The config registry may override them. */
export const PhoneVerificationConfig = z.object({
  /** A code works this long after it was sent. */
  codeTtlMinutes: z.number().int().min(1).max(60),
  /** Wrong guesses allowed on one code (a resend starts a new code). */
  maxAttemptsPerCode: z.number().int().min(1).max(10),
  /** Wait between two codes to the same user. */
  resendCooldownSeconds: z.number().int().min(10).max(3_600),
  /** Codes per verification (the first one included). */
  maxSendsPerVerification: z.number().int().min(1).max(10),
  /** Codes per user in any 24 hours, across numbers. */
  maxSendsPerUserPerDay: z.number().int().min(1).max(20),
  /** Shared rate-limiter budgets (ADR 0031) on code requests. */
  limits: z.object({
    /** Per destination number, whoever asks: nobody floods one phone. */
    perNumber: Budget,
    /** Per client address. */
    perIp: Budget,
    /** Code checks per user. */
    confirmPerUser: Budget,
  }),
  /**
   * Committing to a match hold deposit (posting one, accepting one) needs a verified
   * number: the other club must be able to reach a person. On by default.
   */
  requireVerifiedPhoneForDeposits: z.boolean(),
})
export type PhoneVerificationConfig = z.infer<typeof PhoneVerificationConfig>

const HOUR = 3_600_000

export const DEFAULT_PHONE_VERIFICATION_CONFIG: PhoneVerificationConfig =
  PhoneVerificationConfig.parse({
    codeTtlMinutes: 10,
    maxAttemptsPerCode: 5,
    resendCooldownSeconds: 60,
    maxSendsPerVerification: 5,
    maxSendsPerUserPerDay: 8,
    limits: {
      perNumber: { limit: 5, windowMs: 24 * HOUR },
      perIp: { limit: 20, windowMs: HOUR },
      confirmPerUser: { limit: 30, windowMs: HOUR },
    },
    requireVerifiedPhoneForDeposits: true,
  })

/** The SMS template of the code (registered with the carriers word for word). */
export const PHONE_CODE_MESSAGE_KEY = 'PhoneVerification.codeMessage.v1'

export type PendingPhoneVerification = {
  phoneE164: string
  expiresAt: Date
  attempts: number
  sends: number
  lastSentAt: Date
}

export type PhoneIssueDecision =
  | { kind: 'new' }
  | { kind: 'resend' }
  | { kind: 'refused'; code: PhoneVerificationProblemCode; retryAfterMs?: number }

/**
 * Whether a code may be sent now for `phoneE164`: a first code, a resend to the pending
 * number, or a new verification that replaces a pending one for another number. The
 * cooldown counts from the last code the user received, whatever the number.
 */
export function phoneIssueDecision(
  pending: PendingPhoneVerification | null,
  phoneE164: string,
  sendsLastDay: number,
  now: Date,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): PhoneIssueDecision {
  if (sendsLastDay >= cfg.maxSendsPerUserPerDay) {
    return { kind: 'refused', code: 'phone_verification_rate_limited' }
  }
  if (!pending) return { kind: 'new' }
  const wait = pending.lastSentAt.getTime() + cfg.resendCooldownSeconds * 1000 - now.getTime()
  if (wait > 0) return { kind: 'refused', code: 'phone_resend_cooldown', retryAfterMs: wait }
  if (pending.phoneE164 !== phoneE164) return { kind: 'new' }
  if (pending.sends >= cfg.maxSendsPerVerification) {
    return { kind: 'refused', code: 'phone_verification_rate_limited' }
  }
  return { kind: 'resend' }
}

/** May the user try a code on the pending verification now? Null when yes. */
export function phoneAttemptRefusal(
  p: PendingPhoneVerification | null,
  now: Date,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): PhoneVerificationProblemCode | null {
  if (!p) return 'phone_verification_not_pending'
  if (p.attempts >= cfg.maxAttemptsPerCode) return 'phone_code_attempts_exhausted'
  if (now.getTime() >= p.expiresAt.getTime()) return 'phone_code_expired'
  return null
}

export function phoneCodeExpiresAt(
  now: Date,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): Date {
  return new Date(now.getTime() + cfg.codeTtlMinutes * 60_000)
}

export function phoneResendAvailableAt(
  lastSentAt: Date,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): Date {
  return new Date(lastSentAt.getTime() + cfg.resendCooldownSeconds * 1000)
}

/** What is left of a pending verification, for the client. */
export function phoneVerificationRemaining(
  p: PendingPhoneVerification,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
) {
  return {
    attemptsLeft: Math.max(0, cfg.maxAttemptsPerCode - p.attempts),
    sendsLeft: Math.max(0, cfg.maxSendsPerVerification - p.sends),
  }
}
