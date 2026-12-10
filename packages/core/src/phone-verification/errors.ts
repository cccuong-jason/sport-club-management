import type { ErrorCode, PhoneVerificationProblemCode } from '@scm/contract'
import type { DomainError } from '../domain/context'

/** Generic classes of phone verification refusals (HTTP status), like VerificationError. */
export type PhoneErrorClass =
  DomainError['code'] | Extract<ErrorCode, 'too_many_requests' | 'unavailable'>

const BASE: Record<PhoneVerificationProblemCode, PhoneErrorClass> = {
  phone_not_mobile: 'validation_failed',
  phone_verification_not_configured: 'unavailable',
  phone_sms_failed: 'unavailable',
  phone_resend_cooldown: 'too_many_requests',
  phone_verification_rate_limited: 'too_many_requests',
  phone_verification_not_pending: 'conflict',
  phone_code_invalid: 'validation_failed',
  phone_code_expired: 'conflict',
  phone_code_attempts_exhausted: 'conflict',
  phone_in_use: 'conflict',
}

export const phoneProblemClass = (code: PhoneVerificationProblemCode) => BASE[code]

/**
 * A refusal by the phone verification rules: `code` is the generic class, `problemCode`
 * the specific machine code. `retryAfterMs` is set for waits (cooldown, budgets).
 */
export class PhoneVerificationError extends Error {
  readonly code: PhoneErrorClass
  constructor(
    readonly problemCode: PhoneVerificationProblemCode,
    readonly retryAfterMs: number | null = null,
    message: string = problemCode,
  ) {
    super(message)
    this.code = BASE[problemCode]
    this.name = 'PhoneVerificationError'
  }
}
