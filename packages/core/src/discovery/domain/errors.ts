import type { DiscoveryProblemCode } from '@scm/contract'
import { DomainError } from '../../domain/context'

/** Codes core raises. `rate_limited` (429) is raised by the API's limiter only. */
export type CoreDiscoveryProblemCode = Exclude<DiscoveryProblemCode, 'rate_limited'>

/** Generic class (HTTP status) of each discovery refusal. */
const BASE: Record<CoreDiscoveryProblemCode, DomainError['code']> = {
  invalid_location: 'validation_failed',
  radius_too_large: 'validation_failed',
  invalid_bbox: 'validation_failed',
  bbox_too_large: 'validation_failed',
  invalid_time_window: 'validation_failed',
  time_window_too_large: 'validation_failed',
  invalid_price_range: 'validation_failed',
  query_too_short: 'validation_failed',
  invalid_cursor: 'validation_failed',
  discovery_profile_required: 'conflict',
  cannot_block_self: 'validation_failed',
}

/**
 * A refusal by the discovery rules. `code` is the generic class (HTTP status);
 * `problemCode` is the specific machine code clients switch on.
 */
export class DiscoveryError extends DomainError {
  constructor(
    readonly problemCode: CoreDiscoveryProblemCode,
    message: string = problemCode,
  ) {
    super(BASE[problemCode], message)
    this.name = 'DiscoveryError'
  }
}

export const discoveryErrorBase = (code: CoreDiscoveryProblemCode) => BASE[code]
