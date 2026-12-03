/**
 * Timing and threshold rules for matches. One place, so the API, the docs and
 * the tests agree. Durations are in the unit their name says.
 *
 * Accept cut-off, deposit window, late cancel and result auto-confirmation were
 * decided by the owner on 3 Dec 2026 (ADR 0024).
 */
export const MATCH_RULES = {
  /** Accepting a match closes this long before kick-off (with or without a deposit). */
  acceptCutoffBeforeStartHours: 3,
  /** A deposit is due this long after acceptance... */
  depositWindowHours: 24,
  /** ...but never later than this long before kick-off. */
  depositCutoffBeforeStartHours: 3,
  /**
   * Default late-cancel window: cancelling a confirmed match this close to kick-off
   * carries the Art. 328 penalty (guest: deposit kept by the host; host: double refund). Mirrored by the contract and DB defaults of
   * `lateCancelHours` (a unit test keeps the contract in step).
   */
  lateCancelDefaultHours: 24,
  /** An undisputed result is confirmed automatically this long after the match ends. */
  resultConfirmHours: 48,
  /**
   * A settlement obligation (refund or double refund) is due this long after the match
   * ended or the waiver was accepted (ADR 0026; starting value, owner may tune).
   */
  obligationDueHours: 72,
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
