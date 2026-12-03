import type { LevelRange } from '@scm/contract'
import {
  inflateDeviation,
  idlePeriods,
  isProvisionalLevel,
  levelBand,
  REPUTATION,
  type Glicko,
} from '../../matches/domain/reputation'
import { DEFAULT_DISCOVERY_CONFIG } from './config'

/** What discovery needs of a team's stored reputation (team_reputations). */
export type StoredLevel = {
  rating: number
  deviation: number
  volatility: number
  ratedMatches: number
  lastRatedAt: Date | null
}

export const INITIAL_LEVEL: StoredLevel = {
  rating: REPUTATION.glickoInitialRating,
  deviation: REPUTATION.glickoInitialDeviation,
  volatility: REPUTATION.glickoInitialVolatility,
  ratedMatches: 0,
  lastRatedAt: null,
}

export type Interval = { lo: number; hi: number }

/**
 * The level as of `now`: the deviation grows back for idle rating periods (Glicko-2),
 * so a team that stopped playing becomes less certain, not stuck at an old precision.
 */
export function effectiveLevel(s: StoredLevel, now: Date): Glicko & { ratedMatches: number } {
  const g = inflateDeviation(
    { rating: s.rating, deviation: s.deviation, volatility: s.volatility },
    idlePeriods(s.lastRatedAt, now),
  )
  return { ...g, ratedMatches: s.ratedMatches }
}

/** rating +- k deviations (k = 2: about 95% of where the true level is). */
export function ratingInterval(
  rating: number,
  deviation: number,
  k: number = DEFAULT_DISCOVERY_CONFIG.levelIntervalK,
): Interval {
  return { lo: rating - k * deviation, hi: rating + k * deviation }
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.lo <= b.hi && b.lo <= a.hi
}

/** The level bands (1..5) an interval spans. */
export function bandsOf(i: Interval): { bandMin: 1 | 2 | 3 | 4 | 5; bandMax: 1 | 2 | 3 | 4 | 5 } {
  return { bandMin: levelBand(i.lo), bandMax: levelBand(i.hi) }
}

/** The viewer's interval reaches into the post's declared bands [levelMin, levelMax]. */
export function fitsDeclaredBands(viewer: Interval, levelMin: number, levelMax: number): boolean {
  const { bandMin, bandMax } = bandsOf(viewer)
  return bandMin <= levelMax && levelMin <= bandMax
}

export function levelRange(
  s: StoredLevel,
  now: Date,
  k: number = DEFAULT_DISCOVERY_CONFIG.levelIntervalK,
): LevelRange & { interval: Interval } {
  const e = effectiveLevel(s, now)
  const interval = ratingInterval(e.rating, e.deviation, k)
  return {
    rating: Math.round(e.rating),
    deviation: Math.round(e.deviation),
    ...bandsOf(interval),
    provisional: isProvisionalLevel(e.deviation, e.ratedMatches),
    interval,
  }
}
