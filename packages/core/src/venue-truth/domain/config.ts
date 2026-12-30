import type { ObservationField, SourceKind } from '@scm/contract'
import { DEFAULT_CORROBORATION_CONFIG, type CorroborationConfig } from './corroboration-config'

/** The closure-hint rule (ADR 0040, closure.ts). */
export type ClosureConfig = {
  /** Hints older than this many days do not count (owner: 60). */
  windowDays: number
  /** Sum of independent witness weights needed to flag a venue (owner: 2). */
  minWitnessWeight: number
  /** Weight of a witness that only stopped listing the venue (`not_seen`; owner: half). */
  notSeenWeight: number
  /** Stored with every decision. */
  ruleVersion: string
}

/**
 * Tunable numbers of the venue truth model. Everything here is a starting point to be
 * calibrated against verified outcomes (ADR 0014); functions take a config so tests and
 * calibration runs can pass their own.
 */
export type VenueTruthConfig = {
  /** How often a source kind is right, before anything else is known (0..1). */
  sourcePriors: Record<SourceKind, number>
  /** Per-field overrides of the source prior (e.g. map providers are good at location). */
  sourceFieldPriors: Partial<Record<SourceKind, Partial<Record<ObservationField, number>>>>
  /** Days after which an observation counts half as much. Prices change fast, locations slowly. */
  halfLifeDays: Record<ObservationField, number>
  /** Sources that count as a first-hand check of the venue. */
  verifyingSources: readonly SourceKind[]
  /** A venue is `verified` when a verifying source saw it within this many days (owner: 90). */
  verifiedWithinDays: number
  /** No observation at all for this long is a `possibly_closed` signal (owner: 365). */
  inactiveAfterDays: number
  /** Failed calls in a row before the phone counts as unreachable. */
  unreachableLimit: number
  /** A non-open status fact at or above this confidence makes a venue `possibly_closed`. */
  closedStatusMinConfidence: number
  /** Independent sources on the location (or name) needed for `multi_source`. */
  multiSourceMin: number
  /** A rival value is a conflict when its support is at least this share of the winner's... */
  conflictRatio: number
  /** ...and at least this much in absolute terms. */
  conflictFloor: number
  /** How strongly rival values pull the winner's confidence down (0 = not at all). */
  rivalPenalty: number
  agreement: {
    locationM: number
    nameSimilarity: number
    addressSimilarity: number
    priceRelative: number
    priceAbsoluteVnd: number
    hoursOverlap: number
  }
  resolution: {
    /**
     * Radius ingest searches for venues to score against a candidate. The decision itself is
     * the venue matcher's (venue-resolution/domain, ADR 0037).
     */
    searchRadiusM: number
  }
  closure: ClosureConfig
  /**
   * Sources whose observations add weight to a value but never count as a supporting source
   * (multi_source, conflict counts) nor as activity: the LLM judge reads other sources'
   * snapshots, so it is not a witness of its own (ADR 0045).
   */
  nonWitnessSources: readonly SourceKind[]
  /**
   * Sources that only fill gaps (ADR 0073): where any other source states a fact, their value
   * counts when it says the same and is left out when it does not. They never replace a value
   * and never turn one into a conflict.
   */
  fillOnlySources: readonly SourceKind[]
  /** Cross-source corroboration per field (ADR 0045). */
  corroboration: CorroborationConfig
}

export const DEFAULT_VENUE_TRUTH_CONFIG: VenueTruthConfig = {
  sourcePriors: {
    google_places: 0.7,
    osm: 0.6,
    web_page: 0.5,
    facebook_page: 0.55,
    tiktok: 0.35,
    directory_site: 0.4,
    // Mostly Facebook pages at second hand (ADR 0073); the owner's sample may move it.
    overture: 0.4,
    zalo_inquiry: 0.85,
    player_checkin: 0.75,
    owner: 0.9,
    operator: 0.95,
    // Remote verification (ADR 0028): an inquiry answered by the venue itself is strong;
    // a player report is weak on its own (its weight also scales with the reporter).
    operator_inquiry: 0.9,
    player_report: 0.3,
    // A pin computed from an address (ADR 0037). Its extractor confidence carries the match
    // level (house ~0.9, ward ~0.35), so a ward centroid never outweighs a surveyed pin.
    geocoder: 0.6,
    // The LLM judge (ADR 0045): low, so it breaks ties between sources but never outweighs one.
    llm_assessment: 0.2,
  },
  sourceFieldPriors: {
    google_places: { location: 0.9, name: 0.8, phone: 0.75, price: 0.4 },
    osm: { location: 0.85 },
    player_checkin: { location: 0.9, price: 0.8 },
    tiktok: { price: 0.25 },
  },
  halfLifeDays: {
    name: 730,
    address: 730,
    location: 1825,
    phone: 365,
    zalo: 365,
    website: 365,
    price: 90,
    opening_hours: 180,
    pitch_types: 365,
    pitch_count: 365,
    surface: 730,
    lighting: 365,
    parking: 730,
    status: 45,
    photo: 365,
    sport: 365,
  },
  verifyingSources: ['zalo_inquiry', 'player_checkin', 'owner', 'operator', 'operator_inquiry'],
  // Decided by owner, 3 Dec 2026 (ADR 0014). Not a calibration value.
  verifiedWithinDays: 90,
  inactiveAfterDays: 365,
  unreachableLimit: 3,
  closedStatusMinConfidence: 0.4,
  multiSourceMin: 2,
  conflictRatio: 0.5,
  conflictFloor: 0.15,
  rivalPenalty: 0.8,
  agreement: {
    locationM: 50,
    nameSimilarity: 0.6,
    addressSimilarity: 0.6,
    priceRelative: 0.1,
    priceAbsoluteVnd: 10_000,
    hoursOverlap: 0.8,
  },
  resolution: {
    searchRadiusM: 500,
  },
  // Decided by owner, 9 Dec 2026 (ADR 0040): two independent witnesses within 60 days;
  // a dataset that stops listing the venue counts half and never alone.
  closure: {
    windowDays: 60,
    minWitnessWeight: 2,
    notSeenWeight: 0.5,
    ruleVersion: 'closure-v1',
  },
  nonWitnessSources: ['llm_assessment'],
  fillOnlySources: ['overture'],
  corroboration: DEFAULT_CORROBORATION_CONFIG,
}

export const DAY_MS = 86_400_000

export function priorOf(cfg: VenueTruthConfig, source: SourceKind, field: ObservationField) {
  return cfg.sourceFieldPriors[source]?.[field] ?? cfg.sourcePriors[source]
}

export function isVerifyingSource(cfg: VenueTruthConfig, source: SourceKind) {
  return cfg.verifyingSources.includes(source)
}
