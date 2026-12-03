import { DEFAULT_VENUE_VERIFICATION_CONFIG, type VenueVerificationConfig } from './config'

export type InquirySignals = {
  /** How much players want this venue (searches, views, bookings); > 0. */
  demandWeight: number
  /** Venue confidence 0..1 (mean over key facts). */
  confidence: number
  /** Days since the last verifying observation; null = never verified. */
  daysSinceVerified: number | null
  /** Facts currently marked conflicting. */
  conflictingFacts: number
  /** Player reports on the venue not yet resolved. */
  openReports: number
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

/**
 * Which venue deserves a message first: demand x (uncertainty scaled by staleness, plus
 * conflicts and open reports). Monotonic: more demand, staleness, conflicts or reports
 * never lower it; more confidence never raises it. Staleness saturates at
 * `verifiedWithinDays` (a venue verified long ago counts like a never verified one).
 */
export function inquiryPriority(
  s: InquirySignals,
  verifiedWithinDays = 90,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): number {
  const demand = Number.isFinite(s.demandWeight) ? Math.max(0, s.demandWeight) : 0
  const uncertainty = 1 - clamp01(s.confidence)
  const staleness =
    s.daysSinceVerified === null
      ? 1
      : clamp01(Math.max(0, s.daysSinceVerified) / verifiedWithinDays)
  const conflicts = clamp01(Math.max(0, s.conflictingFacts) / 2)
  const reports = clamp01(Math.max(0, s.openReports) / 3)
  const score =
    uncertainty * (0.5 + 0.5 * staleness) +
    cfg.inquiry.weights.conflict * conflicts +
    cfg.inquiry.weights.reports * reports
  return Math.round(demand * score * 10_000) / 10_000
}
