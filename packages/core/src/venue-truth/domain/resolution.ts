import type { LocationValue, VenueMatchBand } from '@scm/contract'
import { prepareEntity, type MatchEntity } from '../../venue-resolution/domain/entity'
import { DEFAULT_MATCHER_CONFIG, type MatcherConfig } from '../../venue-resolution/domain/config'
import { pairFeatures } from '../../venue-resolution/domain/features'
import { scorePair } from '../../venue-resolution/domain/score'
import type { LatLng } from './geo'

/** What ingest knows about a crawled candidate (or a known venue) for entity resolution. */
export type ResolutionCandidate = {
  name: string
  location: (LatLng & Partial<Pick<LocationValue, 'accuracyM' | 'method' | 'level'>>) | null
  /** Phone and Zalo numbers in any format. */
  phones: readonly string[]
  /** Other names sources gave it. */
  aliases?: readonly string[]
  pitchTypes?: readonly string[]
  addresses?: readonly string[]
  websites?: readonly string[]
  sourceFamilies?: readonly string[]
}

export type NearbyVenue = ResolutionCandidate & { id: string }

export type MatchScore = {
  venueId: string
  distanceM: number | null
  nameSimilarity: number
  sharedPhone: boolean
  /** The scoring matcher's log-odds and band (ADR 0037). */
  score: number
  band: VenueMatchBand
}

export type MatchResult =
  | { outcome: 'match'; venueId: string; scores: MatchScore[] }
  | { outcome: 'new'; scores: MatchScore[] }
  | { outcome: 'ambiguous'; venueIds: string[]; scores: MatchScore[] }

export function toMatchEntity(id: string, c: ResolutionCandidate): MatchEntity {
  return {
    id,
    // An unnamed candidate (generated label, ADR 0040) has no name: '' is no name evidence.
    names: [c.name, ...(c.aliases ?? [])].filter((n) => n.trim().length > 0),
    phones: c.phones,
    location: c.location
      ? {
          lat: c.location.lat,
          lng: c.location.lng,
          accuracyM: c.location.accuracyM ?? null,
          method: c.location.method,
          level: c.location.level,
        }
      : null,
    pitchTypes: c.pitchTypes ?? [],
    addresses: c.addresses ?? [],
    websites: c.websites ?? [],
    sourceFamilies: c.sourceFamilies ?? [],
  }
}

/**
 * Is a crawled candidate a venue we already know? Each nearby venue is scored with the venue
 * matcher (ADR 0037, the same score the dedupe job uses):
 *
 * - match: exactly one venue in the auto-merge band (no veto: never sibling pitches, never
 *   precise pins far apart, always a shared number, website or strong name);
 * - ambiguous: more than one auto-merge venue, or one scoring at least `bands.ingestHold`
 *   (likely the same, not sure): held in a resolution review, no venue is created (ADR 0017);
 * - new: nothing that likely. Pairs between the review band and `ingestHold` become venues and
 *   the dedupe job queues them for review, so a doubtful candidate is not hidden from players.
 */
export function matchCandidate(
  candidate: ResolutionCandidate,
  nearby: readonly NearbyVenue[],
  cfg: MatcherConfig = DEFAULT_MATCHER_CONFIG,
): MatchResult {
  const c = prepareEntity(toMatchEntity('candidate', candidate))
  const auto: string[] = []
  const hold: { id: string; score: number }[] = []
  const scores = nearby.map((v): MatchScore => {
    const f = pairFeatures(c, prepareEntity(toMatchEntity(v.id, v)))
    const s = scorePair(f, cfg)
    if (s.band === 'auto_merge') auto.push(v.id)
    else if (s.score >= cfg.bands.ingestHold) hold.push({ id: v.id, score: s.score })
    return {
      venueId: v.id,
      distanceM: f.distanceM === null ? null : Math.round(f.distanceM),
      nameSimilarity: f.nameSimilarity,
      sharedPhone: f.sharedPhone,
      score: s.score,
      band: s.band,
    }
  })
  if (auto.length === 1 && hold.length === 0) {
    return { outcome: 'match', venueId: auto[0]!, scores }
  }
  if (auto.length > 0 || hold.length > 0) {
    hold.sort((a, b) => b.score - a.score)
    return { outcome: 'ambiguous', venueIds: [...auto, ...hold.map((h) => h.id)], scores }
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
