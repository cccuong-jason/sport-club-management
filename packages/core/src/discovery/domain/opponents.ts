import type { SuggestionReason } from '@scm/contract'
import { DEFAULT_DISCOVERY_CONFIG, type OpponentConfig } from './config'
import { overlaps, type Interval } from './level'

const DAY_MS = 86_400_000

export type OpponentInput = {
  distanceM: number
  radiusM: number
  viewer: { rating: number; interval: Interval }
  candidate: { rating: number; interval: Interval; provisional: boolean }
  reliability: { matches: number; noShowRate: number | null; lateCancelRate: number | null }
  lastActiveAt: Date | null
}

export type OpponentExclusion = 'too_far' | 'level_mismatch' | 'unreliable' | 'inactive'

export type OpponentEvaluation = {
  eligible: boolean
  exclusions: OpponentExclusion[]
  score: number
  parts: { level: number; distance: number; reliability: number; activity: number }
  reasons: SuggestionReason[]
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0)

function knownReliability(r: OpponentInput['reliability'], c: OpponentConfig) {
  return r.matches >= c.reliabilityMinMatches && r.noShowRate !== null
}

/**
 * Scores one candidate opponent for a club and explains it (ADR 0027).
 * - Hard filters: within the radius, rating intervals overlap, not a known no-show team,
 *   active within `inactiveDays`.
 * - Score: weighted level closeness, distance, reliability and recent activity (0..1).
 *   Monotonic: closer, a smaller rating gap, fewer no-shows or late cancels, or more
 *   recent activity is never worse, all else equal (property-tested).
 * - Reasons: level_match, nearby, reliable, recently_active.
 */
export function evaluateOpponent(
  o: OpponentInput,
  now: Date,
  c: OpponentConfig = DEFAULT_DISCOVERY_CONFIG.opponent,
): OpponentEvaluation {
  const gap = Math.abs(o.viewer.rating - o.candidate.rating)
  const level = clamp01(1 - gap / c.levelGapZero)
  const distance = o.radiusM > 0 ? clamp01(1 - Math.max(0, o.distanceM) / o.radiusM) : 0
  const known = knownReliability(o.reliability, c)
  const noShow = o.reliability.noShowRate ?? 0
  const lateCancel = o.reliability.lateCancelRate ?? 0
  const reliability = known ? clamp01(1 - (2 * noShow + lateCancel)) : c.unknownReliability
  const idleDays =
    o.lastActiveAt === null
      ? null
      : Math.max(0, (now.getTime() - o.lastActiveAt.getTime()) / DAY_MS)
  const activity = idleDays === null ? 0 : Math.pow(0.5, idleDays / c.activityHalfLifeDays)

  const exclusions: OpponentExclusion[] = []
  if (o.distanceM > o.radiusM) exclusions.push('too_far')
  const levelOverlap = overlaps(o.viewer.interval, o.candidate.interval)
  if (!levelOverlap) exclusions.push('level_mismatch')
  if (known && noShow > c.excludeNoShowRate) exclusions.push('unreliable')
  if (idleDays === null || idleDays > c.inactiveDays) exclusions.push('inactive')

  const reasons: SuggestionReason[] = []
  if (levelOverlap && gap <= c.levelMatchMaxGap && !o.candidate.provisional) {
    reasons.push('level_match')
  }
  if (o.distanceM <= c.nearbyM) reasons.push('nearby')
  if (known && noShow <= c.reliableMaxNoShowRate && lateCancel <= c.reliableMaxLateCancelRate) {
    reasons.push('reliable')
  }
  if (idleDays !== null && idleDays <= c.recentlyActiveDays) reasons.push('recently_active')

  const w = c.weights
  const score = clamp01(
    w.level * level + w.distance * distance + w.reliability * reliability + w.activity * activity,
  )
  return {
    eligible: exclusions.length === 0,
    exclusions,
    score,
    parts: { level, distance, reliability, activity },
    reasons,
  }
}

/** Best first; ties by club id so the order is stable. */
export function compareSuggestions(
  a: { score: number; clubId: string },
  b: { score: number; clubId: string },
): number {
  return b.score - a.score || (a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0)
}
