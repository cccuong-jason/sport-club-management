import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from './config'
import { distanceM, type LatLng } from './geo'
import {
  nameSimilarity,
  namesHaveConflictingNumbers,
  normalizeVenueName,
  toE164,
} from './normalize'

export type ResolutionCandidate = {
  name: string
  location: LatLng | null
  /** Phone and Zalo numbers in any format. */
  phones: readonly string[]
}

export type NearbyVenue = ResolutionCandidate & { id: string }

export type MatchScore = {
  venueId: string
  distanceM: number | null
  nameSimilarity: number
  sharedPhone: boolean
}

export type MatchResult =
  | { outcome: 'match'; venueId: string; scores: MatchScore[] }
  | { outcome: 'new'; scores: MatchScore[] }
  | { outcome: 'ambiguous'; venueIds: string[]; scores: MatchScore[] }

function phoneSet(phones: readonly string[]) {
  return new Set(phones.map((p) => toE164(p)).filter((p): p is string => p !== null))
}

/**
 * Is a crawled candidate a venue we already know?
 *
 * - match: exactly one venue is clearly the same place: a shared phone nearby (or without
 *   coordinates), a strongly similar name within `matchDistanceM`, or a loosely similar
 *   name on the same spot (`sameSpotM`). Names whose numbers differ ("...1" vs "...2") are
 *   never a clear match (sibling pitches).
 * - ambiguous: no clear match but something plausible (similar name close by, a shared
 *   phone far away, a strong name match a few hundred metres off, a nameless candidate
 *   close by), or more than one clear match. Goes to a resolution review.
 * - new: nothing plausible.
 */
export function matchCandidate(
  candidate: ResolutionCandidate,
  nearby: readonly NearbyVenue[],
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): MatchResult {
  const r = cfg.resolution
  const candidatePhones = phoneSet(candidate.phones)
  const candidateKey = normalizeVenueName(candidate.name)
  const clear: string[] = []
  const plausible: string[] = []

  const scores = nearby.map((v): MatchScore => {
    const d = candidate.location && v.location ? distanceM(candidate.location, v.location) : null
    const sim = nameSimilarity(candidate.name, v.name)
    const venuePhones = phoneSet(v.phones)
    const sharedPhone = [...candidatePhones].some((p) => venuePhones.has(p))
    const siblings = namesHaveConflictingNumbers(candidate.name, v.name)
    const near = d !== null && d < r.matchDistanceM
    const nameless = !candidateKey || !normalizeVenueName(v.name)

    const isClear =
      !siblings &&
      ((sharedPhone && (d === null || near)) ||
        (near && sim >= r.strongName) ||
        (d !== null && d < r.sameSpotM && sim >= r.weakName))
    const isPlausible =
      (near && (sim >= r.weakName || nameless)) ||
      (sharedPhone && !isClear) ||
      (d !== null && d < r.reviewDistanceM && sim >= r.strongName)

    if (isClear) clear.push(v.id)
    else if (isPlausible) plausible.push(v.id)
    return {
      venueId: v.id,
      distanceM: d === null ? null : Math.round(d),
      nameSimilarity: Math.round(sim * 1000) / 1000,
      sharedPhone,
    }
  })

  if (clear.length === 1) return { outcome: 'match', venueId: clear[0]!, scores }
  if (clear.length > 1 || plausible.length > 0) {
    return { outcome: 'ambiguous', venueIds: [...clear, ...plausible], scores }
  }
  return { outcome: 'new', scores }
}

/**
 * Interface for whoever settles an ambiguous candidate later (an operator screen, or an
 * LLM judge with the evidence). Not wired yet: reviews stay open until someone decides.
 */
export type ResolutionDecision =
  { decision: 'match'; venueId: string } | { decision: 'new' } | { decision: 'unsure' }

export interface ResolutionJudge {
  judge(input: {
    candidate: ResolutionCandidate
    venues: readonly NearbyVenue[]
    scores: readonly MatchScore[]
  }): Promise<ResolutionDecision>
}

/** Default judge: never decides, so ambiguous pairs wait for a human. */
export const undecidedJudge: ResolutionJudge = {
  judge: async () => ({ decision: 'unsure' }),
}
