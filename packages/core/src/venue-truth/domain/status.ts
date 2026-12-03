import type { VenueOperatingStatus, VenueStatus } from '@scm/contract'
import { DAY_MS, DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from './config'

/** Why a venue got its status (machine codes, for operators and debugging). */
export type VenueStatusReason =
  | 'reported_closed'
  | 'phone_unreachable'
  | 'no_recent_activity'
  | 'recently_verified'
  | 'independent_sources'
  | 'single_source'
  | 'owner_claimed'

export type VenueStatusSignals = {
  /** The computed `status` fact, if any source reported one. */
  statusFact: { value: VenueOperatingStatus; confidence: number } | null
  /** Independent sources behind the location fact (or the name when there is no location). */
  identitySources: number
  /** Latest observation from a verifying source (Zalo inquiry, check-in, owner, operator). */
  lastVerifyingAt: Date | null
  /** Latest observation of any kind. */
  lastActivityAt: Date | null
  /** Failed contact attempts in a row. */
  phoneUnreachableCount: number
  /** Phase 3: an owner account claimed the venue. */
  ownerClaimed?: boolean
}

/**
 * Status taxonomy, strongest signal first:
 * 1. possibly_closed: a non-open status fact with enough confidence, an unreachable phone,
 *    or nothing heard for `inactiveAfterDays`.
 * 2. owner_claimed (Phase 3, only when the flag is set).
 * 3. verified: a verifying source within `verifiedWithinDays`.
 * 4. multi_source: enough independent sources agree on the location.
 * 5. unverified.
 */
export function deriveVenueStatus(
  s: VenueStatusSignals,
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): { status: VenueStatus; reasons: VenueStatusReason[] } {
  const closed: VenueStatusReason[] = []
  if (
    s.statusFact &&
    s.statusFact.value !== 'open' &&
    s.statusFact.confidence >= cfg.closedStatusMinConfidence
  ) {
    closed.push('reported_closed')
  }
  if (s.phoneUnreachableCount >= cfg.unreachableLimit) closed.push('phone_unreachable')
  const ageDays = (d: Date | null) =>
    d ? (now.getTime() - d.getTime()) / DAY_MS : Number.POSITIVE_INFINITY
  if (ageDays(s.lastActivityAt) > cfg.inactiveAfterDays) closed.push('no_recent_activity')
  if (closed.length > 0) return { status: 'possibly_closed', reasons: closed }

  if (s.ownerClaimed) return { status: 'owner_claimed', reasons: ['owner_claimed'] }
  if (ageDays(s.lastVerifyingAt) <= cfg.verifiedWithinDays) {
    return { status: 'verified', reasons: ['recently_verified'] }
  }
  if (s.identitySources >= cfg.multiSourceMin) {
    return { status: 'multi_source', reasons: ['independent_sources'] }
  }
  return { status: 'unverified', reasons: ['single_source'] }
}
