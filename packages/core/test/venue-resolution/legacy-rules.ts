/*
 * The ingest matching rules of ADR 0017, kept verbatim (renamed) only to compare them with the
 * scoring matcher of ADR 0037 on the evaluation set. Not used by the product.
 */
import {
  distanceM,
  nameSimilarity,
  namesHaveConflictingNumbers,
  normalizeVenueName,
  toE164,
  type LatLng,
} from '../../src/venue-truth/domain'

type LegacyCandidate = {
  name: string
  location: LatLng | null
  /** Phone and Zalo numbers in any format. */
  phones: readonly string[]
}

type LegacyNearby = LegacyCandidate & { id: string }

type LegacyScore = {
  venueId: string
  distanceM: number | null
  nameSimilarity: number
  sharedPhone: boolean
}

type LegacyResult =
  | { outcome: 'match'; venueId: string; scores: LegacyScore[] }
  | { outcome: 'new'; scores: LegacyScore[] }
  | { outcome: 'ambiguous'; venueIds: string[]; scores: LegacyScore[] }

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
export function legacyMatchCandidate(
  candidate: LegacyCandidate,
  nearby: readonly LegacyNearby[],
): LegacyResult {
  // The ADR 0017 thresholds, as they were in DEFAULT_VENUE_TRUTH_CONFIG.resolution.
  const r = {
    matchDistanceM: 150,
    sameSpotM: 40,
    reviewDistanceM: 400,
    strongName: 0.7,
    weakName: 0.35,
  }
  const candidatePhones = phoneSet(candidate.phones)
  const candidateKey = normalizeVenueName(candidate.name)
  const clear: string[] = []
  const plausible: string[] = []

  const scores = nearby.map((v): LegacyScore => {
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
