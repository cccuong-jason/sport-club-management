import type { VenueResolutionProblemCode } from '@scm/contract'
import type { DomainError } from '../../domain/context'

const CLASS: Record<VenueResolutionProblemCode, DomainError['code']> = {
  venue_match_decided: 'conflict',
  venue_match_stale: 'conflict',
  venue_merge_not_found: 'not_found',
  venue_merge_already_split: 'conflict',
  venue_match_invalid_survivor: 'validation_failed',
}

/**
 * A refusal of the review queue or the merge log. `code` is the generic class (HTTP status),
 * `problemCode` the specific machine code; the API maps both like a DomainError. Kept out of
 * DomainError's union so web actions, which map every DomainError code, are unaffected.
 */
export class VenueResolutionError extends Error {
  readonly code: DomainError['code']
  constructor(
    readonly problemCode: VenueResolutionProblemCode,
    message: string = problemCode,
  ) {
    super(message)
    this.code = CLASS[problemCode]
    this.name = 'VenueResolutionError'
  }
}
