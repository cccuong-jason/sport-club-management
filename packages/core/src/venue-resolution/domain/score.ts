import type { VenueMatchBand, VenueMatchFeatures } from '@scm/contract'
import { DEFAULT_MATCHER_CONFIG, type DistanceStep, type MatcherConfig } from './config'

export type PairScore = {
  /** Log-odds, the sum of `contributions`. */
  score: number
  probability: number
  band: VenueMatchBand
  /** Named log-odds terms; zero terms are left out. */
  contributions: Record<string, number>
  /** Why a pair that scored high enough is not merged automatically. */
  vetoes: string[]
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

function step(steps: readonly DistanceStep[], m: number): number {
  for (const s of steps) if (m <= s.maxM) return s.logOdds
  return steps.at(-1)?.logOdds ?? 0
}

export const logistic = (x: number) => 1 / (1 + Math.exp(-x))

/**
 * The transparent weighted score of one pair: a prior plus one log-odds term per feature,
 * then three bands. Vetoes keep a pair out of the auto-merge band (it goes to review):
 *
 * - number_conflict: sibling pitches ("A1"/"A2") are never merged without a human;
 * - far_apart: two precise pins further apart than `maxAutoMergeDistanceM`;
 * - no_identity: neither a shared number, a shared website nor a strong name (>= 0.6);
 * - generic_name: one name is only generic words and no number or website is shared.
 */
export function scorePair(
  f: VenueMatchFeatures,
  cfg: MatcherConfig = DEFAULT_MATCHER_CONFIG,
): PairScore {
  const c: Record<string, number> = { bias: cfg.bias }
  const n = cfg.name

  const phoneNearby =
    f.sharedPhone && f.precisePins && f.distanceM !== null && f.distanceM <= n.phoneNearbyM
  if (!f.genericName) {
    c.name = Math.max(
      phoneNearby ? n.floorWithPhoneNearby : n.floor,
      n.scale * (f.nameSimilarity - n.pivot),
    )
    if (f.nameSimilarity >= 1) c.nameExact = n.exactBonus
    else if (f.nameContained) c.nameContained = n.containedBonus
  }
  if (f.numberConflict) c.numberConflict = n.numberConflict
  if (f.sharedPhone) c.phone = cfg.phone.shared
  else if (f.phonesDiffer) c.phone = cfg.phone.differ
  if (f.sharedWebsite) c.website = cfg.website.shared
  else if (f.websitesDiffer) c.website = cfg.website.differ

  if (f.distanceM !== null) {
    c.distance = f.precisePins
      ? step(cfg.distance, f.distanceM)
      : Math.min(0, step(cfg.coarseDistance, f.effectiveDistanceM ?? 0))
  }
  if (f.pitchTypeOverlap !== null) {
    if (f.pitchTypeOverlap === 0) c.pitchTypes = cfg.pitchTypes.disjoint
    else if (f.pitchTypeOverlap === 1) c.pitchTypes = cfg.pitchTypes.equal
  }
  if (f.ward === 'same') c.ward = cfg.ward.same
  else if (f.ward === 'different') c.ward = cfg.ward.different
  if (f.sameSourceFamily) c.sameSourceFamily = cfg.sameSourceFamily

  const contributions: Record<string, number> = {}
  let score = 0
  for (const [k, v] of Object.entries(c)) {
    if (v === 0) continue
    contributions[k] = round3(v)
    score += v
  }
  score = round3(score)

  const vetoes: string[] = []
  if (f.numberConflict) vetoes.push('number_conflict')
  if (f.precisePins && f.distanceM !== null && f.distanceM > cfg.vetoes.maxAutoMergeDistanceM) {
    vetoes.push('far_apart')
  }
  const identity = f.sharedPhone || f.sharedWebsite || (!f.genericName && f.nameSimilarity >= 0.6)
  if (!identity) vetoes.push('no_identity')
  if (f.genericName && !f.sharedPhone && !f.sharedWebsite) vetoes.push('generic_name')

  let band: VenueMatchBand =
    score >= cfg.bands.autoMerge ? 'auto_merge' : score >= cfg.bands.review ? 'review' : 'distinct'
  if (band === 'auto_merge' && vetoes.length > 0) band = 'review'

  return { score, probability: round3(logistic(score)), band, contributions, vetoes }
}
