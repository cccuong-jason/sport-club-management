/**
 * Tunable numbers of remote venue verification (ADR 0028). Starting values to calibrate
 * against outcomes; every function takes a config so tests and calibration runs can pass
 * their own. Times are stored in UTC; local-time rules use Asia/Ho_Chi_Minh (UTC+7, no DST).
 */
export type VenueVerificationConfig = {
  inquiry: {
    /** A sent inquiry without a reply after this many days becomes `no_reply`. */
    replySlaDays: number
    /** Attempts per verify-queue task (first send + retries). */
    maxAttempts: number
    /** Backoff before attempt n+1: base x 2^(n-1) days, capped. */
    backoffBaseDays: number
    backoffMaxDays: number
    /** Messages go out between these local hours (inclusive start, exclusive end). */
    sendWindowLocal: { startHour: number; endHour: number }
    /** Inquiries one dispatch run sends at most. */
    dispatchPerRun: number
    /** A venue verified within this many days is not asked again by the planner. */
    cooldownDays: number
    /** Tasks below this priority are not worth a message. */
    minPriority: number
    /** Priority terms on top of demand x (1 - confidence). */
    weights: { conflict: number; reports: number }
  }
  claim: {
    codeTtlMinutes: number
    maxCodeAttempts: number
    maxCodesPerClaim: number
    codesPerVenuePerDay: number
    codesPerUserPerDay: number
    maxActiveClaimsPerUser: number
    /** A pending claim whose code expired this long ago becomes `expired`. */
    pendingExpiryHours: number
  }
  report: {
    perUserPerDay: number
    /** Same reporter, venue and kind within this window is a duplicate. */
    duplicateWindowHours: number
    /** Accounts this old (days) report at full weight; younger ones scale down linearly. */
    fullWeightAccountAgeDays: number
    minAgeFactor: number
    /** Beta prior of the reliability score: (confirmed + a) / (n + a + b). */
    reliabilityPrior: { a: number; b: number }
    /** Reporters below this reliability are held for review. */
    holdBelowReliability: number
    burst: {
      windowHours: number
      /** Accounts younger than this count towards a burst. */
      newAccountDays: number
      /** This many reports from new accounts in the window hold the venue's reports. */
      threshold: number
    }
  }
}

export const DEFAULT_VENUE_VERIFICATION_CONFIG: VenueVerificationConfig = {
  inquiry: {
    replySlaDays: 3,
    maxAttempts: 3,
    backoffBaseDays: 2,
    backoffMaxDays: 14,
    sendWindowLocal: { startHour: 8, endHour: 20 },
    dispatchPerRun: 20,
    cooldownDays: 30,
    minPriority: 0.05,
    weights: { conflict: 0.5, reports: 0.5 },
  },
  claim: {
    codeTtlMinutes: 15,
    maxCodeAttempts: 5,
    maxCodesPerClaim: 3,
    codesPerVenuePerDay: 5,
    codesPerUserPerDay: 5,
    maxActiveClaimsPerUser: 3,
    pendingExpiryHours: 24,
  },
  report: {
    perUserPerDay: 10,
    duplicateWindowHours: 24,
    fullWeightAccountAgeDays: 30,
    minAgeFactor: 0.05,
    reliabilityPrior: { a: 2, b: 2 },
    holdBelowReliability: 0.25,
    burst: { windowHours: 24, newAccountDays: 7, threshold: 3 },
  },
}

export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000
/** Asia/Ho_Chi_Minh is UTC+7 all year (no daylight saving time). */
export const VN_OFFSET_MS = 7 * HOUR_MS
