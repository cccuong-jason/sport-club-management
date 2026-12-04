import type { ErrorCode, VenueVerificationProblemCode } from '@scm/contract'
import type { DomainError } from '../../domain/context'

/**
 * Generic classes of verification refusals: the domain error codes plus `rate_limited`
 * and `unavailable` (paid providers, limits). Kept out of DomainError's union so web
 * actions, which map every DomainError code, are unaffected.
 */
export type VerificationErrorClass =
  DomainError['code'] | Extract<ErrorCode, 'too_many_requests' | 'unavailable'>

const BASE: Record<VenueVerificationProblemCode, VerificationErrorClass> = {
  no_contact_for_channel: 'conflict',
  inquiry_active_exists: 'conflict',
  inquiry_invalid_transition: 'conflict',
  template_not_for_channel: 'validation_failed',
  messenger_not_configured: 'unavailable',
  messenger_unavailable: 'unavailable',
  claims_not_configured: 'unavailable',
  claim_active_exists: 'conflict',
  claim_rate_limited: 'too_many_requests',
  claim_not_pending: 'conflict',
  claim_code_invalid: 'forbidden',
  claim_code_expired: 'conflict',
  claim_attempts_exhausted: 'conflict',
  claim_not_verified: 'conflict',
  claim_not_reviewable: 'conflict',
  claim_not_revocable: 'conflict',
  report_rate_limited: 'too_many_requests',
  report_duplicate: 'conflict',
  report_not_reviewable: 'conflict',
  venue_do_not_contact: 'conflict',
  agent_draft_not_pending: 'conflict',
  agent_conversation_not_open: 'conflict',
}

/** The HTTP class (generic code) of each specific refusal. */
export const verificationProblemClass = (code: VenueVerificationProblemCode) => BASE[code]

/**
 * A refusal by the verification rules. `code` is the generic class (HTTP status);
 * `problemCode` is the specific machine code clients switch on. The API maps any error
 * with a known `code` (and optional `problemCode`) to problem+json, like DomainError.
 */
export class VerificationError extends Error {
  readonly code: VerificationErrorClass
  constructor(
    readonly problemCode: VenueVerificationProblemCode,
    message: string = problemCode,
  ) {
    super(message)
    this.code = BASE[problemCode]
    this.name = 'VerificationError'
  }
}
