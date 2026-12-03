import {
  DAY_MS,
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  HOUR_MS,
  VN_OFFSET_MS,
  type VenueVerificationConfig,
} from './config'

/** When a sent inquiry stops waiting for a reply. */
export function replyDueAt(
  sentAt: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): Date {
  return new Date(sentAt.getTime() + cfg.inquiry.replySlaDays * DAY_MS)
}

/** Backoff in days before attempt `attempt + 1` (attempt is 1-based). */
export function backoffDays(
  attempt: number,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): number {
  const n = Math.max(1, Math.floor(attempt))
  return Math.min(cfg.inquiry.backoffMaxDays, cfg.inquiry.backoffBaseDays * 2 ** (n - 1))
}

/**
 * After attempt `attempt` timed out at `timedOutAt`: when the next attempt may go out,
 * or null when the task has used all its attempts.
 */
export function nextAttemptAt(
  timedOutAt: Date,
  attempt: number,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): Date | null {
  if (attempt >= cfg.inquiry.maxAttempts) return null
  return new Date(timedOutAt.getTime() + backoffDays(attempt, cfg) * DAY_MS)
}

/** Hour of day (0-23) in Asia/Ho_Chi_Minh. */
export function localHour(at: Date): number {
  return new Date(at.getTime() + VN_OFFSET_MS).getUTCHours()
}

/** True when a message may go out now (local daytime, so venues are not woken at night). */
export function isWithinSendWindow(
  at: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): boolean {
  const h = localHour(at)
  const { startHour, endHour } = cfg.inquiry.sendWindowLocal
  return h >= startHour && h < endHour
}

/** The next instant (>= at) inside the send window. */
export function nextSendWindowStart(
  at: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): Date {
  if (isWithinSendWindow(at, cfg)) return at
  const local = new Date(at.getTime() + VN_OFFSET_MS)
  const startLocal = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    cfg.inquiry.sendWindowLocal.startHour,
  )
  const start = startLocal - VN_OFFSET_MS
  return new Date(start > at.getTime() ? start : start + 24 * HOUR_MS)
}
