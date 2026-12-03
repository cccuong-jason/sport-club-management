import type { Context } from 'hono'
import { HttpProblem } from './problem'

/** What one request costs against a key's budget. */
export type RateDecision = {
  allowed: boolean
  limit: number
  remaining: number
  /** Milliseconds until the window resets. */
  resetMs: number
}

/**
 * Per-key request budget. The in-memory limiter below is per process; behind several API
 * instances use a shared store (Redis, or Postgres) with the same interface (ADR 0027).
 */
export interface RateLimiter {
  take(key: string, now: number): RateDecision
}

/**
 * Fixed-window counter per key. Old windows are dropped lazily, and the map is capped
 * (oldest keys evicted first) so a flood of distinct keys cannot grow memory unbounded.
 */
export function fixedWindowLimiter(opts: {
  limit: number
  windowMs: number
  maxKeys?: number
}): RateLimiter {
  const maxKeys = opts.maxKeys ?? 50_000
  const windows = new Map<string, { start: number; count: number }>()
  return {
    take(key, now) {
      let w = windows.get(key)
      if (!w || now - w.start >= opts.windowMs) {
        windows.delete(key)
        if (windows.size >= maxKeys) {
          const oldest = windows.keys().next().value
          if (oldest !== undefined) windows.delete(oldest)
        }
        w = { start: now, count: 0 }
        windows.set(key, w)
      }
      w.count++
      const resetMs = Math.max(0, w.start + opts.windowMs - now)
      return {
        allowed: w.count <= opts.limit,
        limit: opts.limit,
        remaining: Math.max(0, opts.limit - w.count),
        resetMs,
      }
    },
  }
}

/** Signed-in users get their own budget; anonymous callers share one per address. */
export function rateKey(c: Context, userId: string | null): string {
  if (userId) return `user:${userId}`
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  return `ip:${forwarded || c.req.header('x-real-ip') || 'unknown'}`
}

/** Applies a decision: RateLimit headers always, 429 `rate_limited` when over budget. */
export function enforce(c: Context, d: RateDecision) {
  const reset = Math.ceil(d.resetMs / 1000)
  c.header('ratelimit-limit', String(d.limit))
  c.header('ratelimit-remaining', String(d.remaining))
  c.header('ratelimit-reset', String(reset))
  if (!d.allowed) {
    c.header('retry-after', String(Math.max(1, reset)))
    throw new HttpProblem('too_many_requests', 'Too many requests', undefined, 'rate_limited')
  }
}
