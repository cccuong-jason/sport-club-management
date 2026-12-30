import {
  vnMobileOrNull,
  type SourceKind,
  type VenueClaimStatus,
  type VenueVerificationProblemCode,
} from '@scm/contract'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  scoreField,
  type VenueObservation,
  type VenueTruthConfig,
} from '../../venue-truth/domain'
import { DEFAULT_VENUE_VERIFICATION_CONFIG, HOUR_MS, type VenueVerificationConfig } from './config'
import { VerificationError } from './errors'

/*
 * Owner claim rules (pure). The repository holds the row lock and the code hash; these
 * functions decide what is allowed.
 *
 *   pending_code --right code--> verified          (no competing active claim)
 *        |       --right code--> under_review      (another claim is verified or under review)
 *        |--code expired + grace--> expired
 *        \--withdraw--> revoked
 *   under_review --approve--> verified (competitors revoked) | --reject--> rejected | --withdraw--> revoked
 *   verified --revoke / withdraw--> revoked
 */

export const ACTIVE_CLAIM: readonly VenueClaimStatus[] = [
  'pending_code',
  'verified',
  'under_review',
]

export const CLAIM_TRANSITIONS: Record<VenueClaimStatus, readonly VenueClaimStatus[]> = {
  pending_code: ['pending_code', 'verified', 'under_review', 'expired', 'revoked'],
  under_review: ['verified', 'rejected', 'revoked'],
  verified: ['revoked'],
  rejected: [],
  revoked: [],
  expired: [],
}

/**
 * Sources whose phone number may receive a claim code: ones a claimant cannot write (ADR 0030,
 * addendum). Whoever holds the code becomes the owner, so a kind that is not listed is refused,
 * new kinds included. Left out on purpose:
 * - `player_report`, `player_checkin`, `owner`: written by users;
 * - `osm`, `web_page`, `facebook_page`, `tiktok`, `directory_site`, `overture`: anyone can edit or publish
 *   one, or we cannot tell who wrote the entry;
 * - `operator_inquiry`, `zalo_inquiry`, `operator`: the answer may come from the very number
 *   that was asked, and the observation does not say who first named that number;
 * - `geocoder`, `llm_assessment`: derived from other sources.
 */
export const CLAIM_CONTACT_SOURCES: readonly SourceKind[] = ['google_places']

/**
 * The mobile number (E.164) a claim code may go to, from the venue's observations: the phone
 * the allowed sources state now, whatever number the venue lists. Null when they state none,
 * or only a landline. Sources on probation (ADR 0048) do not count.
 */
export function claimContact(
  observations: readonly VenueObservation[],
  now: Date,
  probationOrigins: ReadonlySet<string> = new Set(),
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): string | null {
  const allowed = observations.filter(
    (o) =>
      o.field === 'phone' &&
      CLAIM_CONTACT_SOURCES.includes(o.source) &&
      !(o.origin && probationOrigins.has(o.origin)),
  )
  const value = scoreField(allowed, now, cfg)?.value
  return typeof value === 'string' ? vnMobileOrNull(value) : null
}

export const isActiveClaim = (s: VenueClaimStatus) => ACTIVE_CLAIM.includes(s)

export function canTransitionClaim(from: VenueClaimStatus, to: VenueClaimStatus) {
  return CLAIM_TRANSITIONS[from].includes(to)
}

export function assertClaimTransition(
  from: VenueClaimStatus,
  to: VenueClaimStatus,
  code: VenueVerificationProblemCode,
) {
  if (!canTransitionClaim(from, to)) {
    throw new VerificationError(code, `Claim in status ${from} cannot become ${to}`)
  }
}

export type CodeState = {
  status: VenueClaimStatus
  codeExpiresAt: Date | null
  codeAttempts: number
  hasCode: boolean
}

/**
 * May the claimant try a code now? Null when yes, otherwise the refusal. An expired or
 * exhausted code does not consume an attempt.
 */
export function codeAttemptRefusal(
  s: CodeState,
  now: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): VenueVerificationProblemCode | null {
  if (s.status !== 'pending_code' || !s.hasCode) return 'claim_not_pending'
  if (s.codeAttempts >= cfg.claim.maxCodeAttempts) return 'claim_attempts_exhausted'
  if (!s.codeExpiresAt || now.getTime() >= s.codeExpiresAt.getTime()) return 'claim_code_expired'
  return null
}

/** Status of a claim whose code was right, given the other active claims on the venue. */
export function statusAfterCorrectCode(
  competing: readonly { status: VenueClaimStatus }[],
): 'verified' | 'under_review' {
  return competing.some((c) => c.status === 'verified' || c.status === 'under_review')
    ? 'under_review'
    : 'verified'
}

export type CodeIssueState = {
  /** The claimant's pending claim on this venue, if any (a resend). */
  existing: { status: VenueClaimStatus; codesSent: number } | null
  /** Codes issued for this venue / by this user in the last 24 hours. */
  venueCodesLastDay: number
  userCodesLastDay: number
  /** The user's active claims on other venues. */
  userActiveClaimsElsewhere: number
}

/** May a (new or resent) code be issued? Null when yes, otherwise the refusal. */
export function codeIssueRefusal(
  s: CodeIssueState,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): VenueVerificationProblemCode | null {
  if (s.existing && s.existing.status !== 'pending_code') return 'claim_active_exists'
  if (!s.existing && s.userActiveClaimsElsewhere >= cfg.claim.maxActiveClaimsPerUser) {
    return 'claim_rate_limited'
  }
  if (s.existing && s.existing.codesSent >= cfg.claim.maxCodesPerClaim) return 'claim_rate_limited'
  if (s.venueCodesLastDay >= cfg.claim.codesPerVenuePerDay) return 'claim_rate_limited'
  if (s.userCodesLastDay >= cfg.claim.codesPerUserPerDay) return 'claim_rate_limited'
  return null
}

/** When a code issued at `now` stops working. */
export function codeExpiresAt(
  now: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): Date {
  return new Date(now.getTime() + cfg.claim.codeTtlMinutes * 60_000)
}

/** A pending claim is abandoned once its code expired `pendingExpiryHours` ago. */
export function isAbandonedClaim(
  s: { status: VenueClaimStatus; codeExpiresAt: Date | null; createdAt: Date },
  now: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): boolean {
  if (s.status !== 'pending_code') return false
  const from = (s.codeExpiresAt ?? s.createdAt).getTime()
  return now.getTime() - from >= cfg.claim.pendingExpiryHours * HOUR_MS
}

/** "+84912345678" -> "+84*******678": enough to recognize, not enough to harvest. */
export function maskDestination(e164: string): string {
  if (e164.length <= 6) return '*'.repeat(e164.length)
  const head = e164.startsWith('+') ? e164.slice(0, 3) : e164.slice(0, 2)
  const tail = e164.slice(-3)
  return `${head}${'*'.repeat(e164.length - head.length - tail.length)}${tail}`
}

/** Six digits, zero-padded, from a random integer in [0, 1e6). */
export function formatCode(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n >= 1_000_000) throw new RangeError('code out of range')
  return String(n).padStart(6, '0')
}
