/**
 * A failure with a stable code. Retryable failures are thrown back to the job
 * queue (retry with backoff); the others end the job and are counted on the
 * run under their code.
 */
export class CrawlError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'CrawlError'
  }
}

export const isCrawlError = (e: unknown): e is CrawlError => e instanceof CrawlError

/** A rate-limit failure that carries the provider's hint of when to try again. */
export type RetryAfterCarrier = { retryAfterMs?: number | null }

export function withRetryAfter(e: CrawlError, retryAfterMs: number | null) {
  return Object.assign(e, { retryAfterMs }) as CrawlError & RetryAfterCarrier
}

const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/**
 * When to try again after a 429, in ms from `now`, or null when the answer gives no hint:
 * `Retry-After` (seconds or an HTTP date), else an `X-RateLimit-Reset` epoch time (seconds or
 * ms, as OpenRouter sends it in a header or in the error body's metadata).
 */
export function rateLimitWaitMs(
  hints: { retryAfter?: string | null; reset?: unknown },
  now: number = Date.now(),
): number | null {
  if (hints.retryAfter?.trim()) {
    const s = finite(hints.retryAfter)
    if (s !== null && s >= 0) return Math.round(s * 1000)
    const at = Date.parse(hints.retryAfter)
    if (!Number.isNaN(at)) return Math.max(0, at - now)
  }
  const reset = finite(hints.reset)
  if (reset === null || reset <= 0) return null
  // An epoch in ms (13 digits) or in seconds (10 digits); anything else is not a time.
  if (reset > 1e12) return Math.max(0, Math.round(reset - now))
  if (reset > 1e9) return Math.max(0, Math.round(reset * 1000 - now))
  return null
}
