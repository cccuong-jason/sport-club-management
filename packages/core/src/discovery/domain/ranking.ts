import type { VenueRank, VenueStatus } from '@scm/contract'
import { DEFAULT_DISCOVERY_CONFIG, type VenueRankingConfig } from './config'

const DAY_MS = 86_400_000

export type VenueRankInput = {
  /** Metres from the search point (or the box centre). */
  distanceM: number
  status: VenueStatus
  /** Venue confidence (0..1). */
  confidence: number
  /** Last confirmation (verification or observation); null = never. */
  freshAt: Date | null
  /** Share of key facts known (0..1). */
  completeness: number
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0)

/** 1 at the point, 0.5 at halfM, towards 0 far away. Never increases with distance. */
export function distancePart(distanceM: number, halfM: number): number {
  return 1 / (1 + Math.max(0, distanceM) / halfM)
}

export function trustPart(status: VenueStatus, confidence: number, c: VenueRankingConfig): number {
  return clamp01(c.statusWeight[status] * c.statusMix + clamp01(confidence) * (1 - c.statusMix))
}

/** 1 when confirmed now (or in the future), halves every half-life, 0 when never confirmed. */
export function freshnessPart(freshAt: Date | null, now: Date, halfLifeDays: number): number {
  if (!freshAt) return 0
  const ageDays = Math.max(0, (now.getTime() - freshAt.getTime()) / DAY_MS)
  return Math.pow(0.5, ageDays / halfLifeDays)
}

/**
 * Relevance of a venue for a search: weighted sum of distance, trust, freshness and
 * completeness, each 0..1. Monotonic in each input: closer, more trusted, fresher or more
 * complete is never worse, all else equal (property-tested). The SQL in the search
 * repository computes the same expression (parity-tested).
 */
export function rankVenue(
  v: VenueRankInput,
  now: Date,
  c: VenueRankingConfig = DEFAULT_DISCOVERY_CONFIG.venue,
): VenueRank {
  const distance = distancePart(v.distanceM, c.distanceHalfM)
  const trust = trustPart(v.status, v.confidence, c)
  const freshness = freshnessPart(v.freshAt, now, c.freshnessHalfLifeDays)
  const completeness = clamp01(v.completeness)
  const w = c.weights
  const score = clamp01(
    w.distance * distance +
      w.trust * trust +
      w.freshness * freshness +
      w.completeness * completeness,
  )
  return { score, distance, trust, freshness, completeness }
}
