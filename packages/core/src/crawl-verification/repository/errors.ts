import type { ErrorCode } from '@scm/contract'

/** Specific refusals of the verification API (ADR 0045). */
export const CRAWL_VERIFICATION_PROBLEMS = {
  proposal_not_found: 'not_found',
  proposal_not_pending: 'conflict',
  proposal_outdated: 'conflict',
  venue_not_found: 'not_found',
} as const satisfies Record<string, Extract<ErrorCode, 'not_found' | 'conflict'>>

export type CrawlVerificationProblem = keyof typeof CRAWL_VERIFICATION_PROBLEMS

/**
 * `code` is the generic class (HTTP status), `problemCode` the specific machine code. Kept
 * out of DomainError's union, like VerificationError.
 */
export class CrawlVerificationError extends Error {
  readonly code: 'not_found' | 'conflict'
  constructor(readonly problemCode: CrawlVerificationProblem) {
    super(problemCode)
    this.code = CRAWL_VERIFICATION_PROBLEMS[problemCode]
    this.name = 'CrawlVerificationError'
  }
}
