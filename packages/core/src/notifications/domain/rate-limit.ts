import type { ExternalChannelKind } from '@scm/contract'

/** At most `limit` sends per `windowMs` per channel, across all workers (fixed windows). */
export type RateLimit = { limit: number; windowMs: number }

export const DEFAULT_RATE_LIMITS: Record<ExternalChannelKind, RateLimit> = {
  // Push services tolerate bursts; this protects our own egress.
  web_push: { limit: 600, windowMs: 60_000 },
  // ZNS quotas are per Official Account and per day; stay well under a burst limit.
  zalo: { limit: 60, windowMs: 60_000 },
  email: { limit: 120, windowMs: 60_000 },
}

export function windowStart(now: Date, windowMs: number): Date {
  if (!(windowMs > 0)) throw new RangeError('windowMs must be > 0')
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs)
}

export function windowEnd(now: Date, windowMs: number): Date {
  return new Date(windowStart(now, windowMs).getTime() + windowMs)
}
