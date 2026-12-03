/**
 * Timing and threshold rules for matches. One place, so the API, the docs and
 * the tests agree. Durations are in the unit their name says.
 */
export const MATCH_RULES = {
  /** A deposit is due this long after acceptance... */
  depositWindowHours: 24,
  /** ...but never later than this long before kick-off. */
  depositCutoffBeforeStartHours: 3,
  /** Without a deposit, acceptance closes this long before kick-off. */
  acceptCutoffBeforeStartMinutes: 60,
  /** An unanswered result proposal is confirmed automatically after this long. */
  resultConfirmHours: 48,
  /** Fair-play ratings are accepted for this long after the match ends. */
  ratingWindowDays: 7,
  /** Check-in opens this long before kick-off and closes this long after the end. */
  checkinOpensMinutesBefore: 60,
  checkinClosesMinutesAfter: 30,
  /** Maximum distance to the pitch, plus up to checkinAccuracyAllowanceM of GPS error. */
  checkinMaxDistanceM: 200,
  checkinAccuracyAllowanceM: 100,
  /** GPS fixes less accurate than this are refused. */
  checkinMaxAccuracyM: 250,
} as const

export const HOUR_MS = 3_600_000
export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000
