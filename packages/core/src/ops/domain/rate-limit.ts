/*
 * Sliding-window counter (ADR 0031): the current fixed window's count plus the previous
 * window's count weighted by the share of it still inside the sliding window. Pure; the
 * counts come from rate_limit_buckets.
 */

/** What one request costs against a key's budget. */
export type RateDecision = {
  allowed: boolean
  limit: number
  remaining: number
  /** Milliseconds until the current window closes. */
  resetMs: number
}

/** Per-key request budget, shared or per process. */
export interface RateLimiter {
  take(key: string, nowMs: number): Promise<RateDecision>
}

export type RateLimitPolicy = { limit: number; windowMs: number }

export function assertPolicy(p: RateLimitPolicy) {
  if (!Number.isInteger(p.limit) || p.limit < 1) throw new RangeError('limit must be >= 1')
  if (!Number.isInteger(p.windowMs) || p.windowMs < 1000) {
    throw new RangeError('windowMs must be at least 1000')
  }
}

/** Start of the fixed window holding `nowMs`. */
export function windowStartOf(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs) * windowMs
}

/**
 * The decision for a request already counted in `current` (the current window's count
 * after this request) given the previous window's final count.
 */
export function slidingDecision(
  p: RateLimitPolicy,
  nowMs: number,
  current: number,
  previous: number,
): RateDecision {
  const start = windowStartOf(nowMs, p.windowMs)
  const elapsed = nowMs - start
  const weight = 1 - elapsed / p.windowMs
  const estimated = Math.max(0, previous) * weight + Math.max(0, current)
  return {
    allowed: estimated <= p.limit,
    limit: p.limit,
    remaining: Math.max(0, Math.floor(p.limit - estimated)),
    resetMs: p.windowMs - elapsed,
  }
}
