import { z } from 'zod'
import { Problem } from './common'
import type { RouteDef } from './routes'

/*
 * Phone verification (ADR 0041): a one-time code by SMS to the user's own number. A
 * verified number is what the product calls a reachable person (e.g. before a club
 * commits to a match hold deposit). Only an HMAC of each code is stored; codes expire,
 * allow a few attempts, and resends wait for a cooldown. Per-number, per-address and
 * per-user budgets on the shared rate limiter keep it from being used to flood a phone.
 */

const TimestampOut = z.iso.datetime({ offset: true })

export const PhoneVerificationProblemCode = z.enum([
  /** Not a Vietnamese mobile number on a known network (400). */
  'phone_not_mobile',
  /** No SMS provider or no code secret (503). */
  'phone_verification_not_configured',
  /** The SMS provider refused or failed; nothing was stored (503). */
  'phone_sms_failed',
  /** A new code was sent less than the cooldown ago (429, Retry-After). */
  'phone_resend_cooldown',
  /** Too many codes for this number, address or user (429). */
  'phone_verification_rate_limited',
  /** No code is pending for the caller (409). */
  'phone_verification_not_pending',
  /** Wrong code; attempts remain (400). */
  'phone_code_invalid',
  /** The code expired; request a new one (409). */
  'phone_code_expired',
  /** Too many wrong codes; request a new one (409). */
  'phone_code_attempts_exhausted',
  /** Another account already verified this number (409; told only to whoever holds the code). */
  'phone_in_use',
])
export type PhoneVerificationProblemCode = z.infer<typeof PhoneVerificationProblemCode>

export const PhoneNetwork = z.enum([
  'viettel',
  'vinaphone',
  'mobifone',
  'vietnamobile',
  'gmobile',
  'itelecom',
  'wintel',
])

export const StartPhoneVerificationInput = z.object({
  /** Any usual spelling: 0912 345 678, +84 912 345 678, 84912345678, old 01xx prefixes. */
  phoneNumber: z.string().trim().min(9).max(24),
})
export type StartPhoneVerificationInput = z.infer<typeof StartPhoneVerificationInput>

export const ConfirmPhoneVerificationInput = z.object({
  code: z.string().regex(/^\d{6}$/, 'Six digits'),
})
export type ConfirmPhoneVerificationInput = z.infer<typeof ConfirmPhoneVerificationInput>

/** A pending code (never the code itself). */
export const PhoneVerificationView = z.object({
  /** "+84*******678". */
  phoneMasked: z.string(),
  network: PhoneNetwork,
  expiresAt: TimestampOut,
  /** When another code may be requested. */
  resendAvailableAt: TimestampOut,
  attemptsLeft: z.number().int().min(0),
  sendsLeft: z.number().int().min(0),
})
export type PhoneVerificationView = z.input<typeof PhoneVerificationView>

/** The caller's own number and whether it is verified. */
export const PhoneStatusView = z.object({
  /** E.164 when it could be normalised, otherwise as entered; null when none. */
  phoneNumber: z.string().nullable(),
  verified: z.boolean(),
  verifiedAt: TimestampOut.nullable(),
  pending: PhoneVerificationView.nullable(),
})
export type PhoneStatusView = z.input<typeof PhoneStatusView>

const problem = (description: string) => ({ description, schema: Problem })

const userProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  500: problem('Unexpected error'),
}

export const phoneVerificationRoutes = {
  getMyPhone: {
    method: 'get',
    path: '/v1/me/phone',
    operationId: 'getMyPhone',
    summary: "The caller's number, whether it is verified, and a pending code",
    tags: ['me'],
    auth: 'user',
    responses: { 200: { description: 'Phone', schema: PhoneStatusView }, ...userProblems },
  },
  startPhoneVerification: {
    method: 'post',
    path: '/v1/me/phone/verification',
    operationId: 'startPhoneVerification',
    summary:
      "Send a one-time code by SMS to this number (again, after the cooldown, to resend). The number becomes the caller's once verified",
    tags: ['me'],
    auth: 'user',
    body: StartPhoneVerificationInput,
    responses: {
      202: {
        description: 'Code sent (or the number is already verified: `verified` true, nothing sent)',
        schema: PhoneStatusView,
      },
      ...userProblems,
      400: problem('Validation failed (`validation_failed`) or not a mobile (`phone_not_mobile`)'),
      429: problem(
        'Wait (`phone_resend_cooldown`) or over budget (`phone_verification_rate_limited`), with Retry-After when known',
      ),
      503: problem(
        'SMS not configured (`phone_verification_not_configured`) or failed (`phone_sms_failed`)',
      ),
    },
  },
  confirmPhoneVerification: {
    method: 'post',
    path: '/v1/me/phone/verification/confirm',
    operationId: 'confirmPhoneVerification',
    summary: "Check the code; on success the number is the caller's verified number",
    tags: ['me'],
    auth: 'user',
    body: ConfirmPhoneVerificationInput,
    responses: {
      200: { description: 'Verified', schema: PhoneStatusView },
      ...userProblems,
      400: problem('Validation failed (`validation_failed`) or wrong code (`phone_code_invalid`)'),
      409: problem(
        'No pending code (`phone_verification_not_pending`), expired (`phone_code_expired`), too many tries (`phone_code_attempts_exhausted`) or verified elsewhere (`phone_in_use`)',
      ),
      429: problem('Too many tries (`phone_verification_rate_limited`)'),
      503: problem('Not configured (`phone_verification_not_configured`)'),
    },
  },
} satisfies Record<string, RouteDef>
