import type { VenueStatus } from '@scm/contract'

/*
 * Every number discovery ranks or filters with, in one place (ADR 0027). They are
 * starting values; every pure function takes a config so they can be tuned and tested.
 */

export type VenueRankingConfig = {
  /** Weights of the four parts; they sum to 1 so the score stays in 0..1. */
  weights: { distance: number; trust: number; freshness: number; completeness: number }
  /** Distance at which the distance part is 0.5 (it is 1 / (1 + d / halfM)). */
  distanceHalfM: number
  /** Trust = status weight x statusMix + confidence x (1 - statusMix). */
  statusMix: number
  statusWeight: Record<VenueStatus, number>
  /** The freshness part halves every this many days since the venue was last confirmed. */
  freshnessHalfLifeDays: number
}

export type OpponentConfig = {
  weights: { level: number; distance: number; reliability: number; activity: number }
  /** Rating gap at which the level part reaches 0. */
  levelGapZero: number
  /** level_match: intervals overlap, gap at most this, and the candidate is not provisional. */
  levelMatchMaxGap: number
  /** nearby: within this distance. */
  nearbyM: number
  /** Below this many matches reliability is unknown (part = unknownReliability). */
  reliabilityMinMatches: number
  unknownReliability: number
  /** reliable: enough matches, no-show rate and late-cancel rate at most these. */
  reliableMaxNoShowRate: number
  reliableMaxLateCancelRate: number
  /** Excluded: enough matches and a no-show rate above this. */
  excludeNoShowRate: number
  /** The activity part halves every this many days. */
  activityHalfLifeDays: number
  /** recently_active: active within this many days. Excluded when idle longer than inactiveDays. */
  recentlyActiveDays: number
  inactiveDays: number
  /** At most this many nearby profiles are scored per request. */
  candidatePool: number
  /**
   * Unpaid settlement obligations (ADR 0031): the score is multiplied by 1 - penalty, with
   * penalty = min(max, base + perExtra x (count - 1) + perWeek x weeks since the oldest
   * went overdue). Zero without unpaid obligations.
   */
  unpaidPenalty: { base: number; perExtra: number; perWeek: number; max: number }
}

export type DiscoveryConfig = {
  venue: VenueRankingConfig
  opponent: OpponentConfig
  /** Rating interval half-width in deviations (2 = about 95%). */
  levelIntervalK: number
  /** Facts below this confidence do not feed filters, prices or completeness. */
  minFactConfidence: number
}

export const DEFAULT_DISCOVERY_CONFIG: DiscoveryConfig = {
  venue: {
    weights: { distance: 0.4, trust: 0.3, freshness: 0.15, completeness: 0.15 },
    distanceHalfM: 2000,
    statusMix: 0.6,
    statusWeight: {
      verified: 1,
      owner_claimed: 1,
      multi_source: 0.7,
      unverified: 0.4,
      possibly_closed: 0,
    },
    freshnessHalfLifeDays: 90,
  },
  opponent: {
    weights: { level: 0.35, distance: 0.25, reliability: 0.25, activity: 0.15 },
    levelGapZero: 400,
    levelMatchMaxGap: 150,
    nearbyM: 5000,
    reliabilityMinMatches: 5,
    unknownReliability: 0.5,
    reliableMaxNoShowRate: 0.1,
    reliableMaxLateCancelRate: 0.15,
    excludeNoShowRate: 0.25,
    activityHalfLifeDays: 30,
    recentlyActiveDays: 30,
    inactiveDays: 180,
    candidatePool: 200,
    unpaidPenalty: { base: 0.2, perExtra: 0.1, perWeek: 0.05, max: 0.6 },
  },
  levelIntervalK: 2,
  minFactConfidence: 0.1,
}

/** Trust order of venue statuses for the minTrust filter (higher = more trusted). */
export const TRUST_RANK: Record<VenueStatus, number> = {
  possibly_closed: 0,
  unverified: 1,
  multi_source: 2,
  verified: 3,
  owner_claimed: 3,
}
