import type { ObservationField, SourceKind } from '@scm/contract'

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
    /** Same place when closer than this (and names or phones agree). */
    matchDistanceM: number
    /** Very close: a loosely similar name is enough. */
    sameSpotM: number
    /** Similar names this close are worth a review even if geocodes disagree. */
    reviewDistanceM: number
    strongName: number
    weakName: number
    /** Radius the repository searches for candidates. */
    searchRadiusM: number
  }
}

export const DEFAULT_VENUE_TRUTH_CONFIG: VenueTruthConfig = {
  sourcePriors: {
    google_places: 0.7,
    osm: 0.6,
    web_page: 0.5,
    facebook_page: 0.55,
    tiktok: 0.35,
    directory_site: 0.4,
    zalo_inquiry: 0.85,
    player_checkin: 0.75,
    owner: 0.9,
    operator: 0.95,
    // Remote verification (ADR 0028): an inquiry answered by the venue itself is strong;
    // a player report is weak on its own (its weight also scales with the reporter).
    operator_inquiry: 0.9,
    player_report: 0.3,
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
    matchDistanceM: 150,
    sameSpotM: 40,
    reviewDistanceM: 400,
    strongName: 0.7,
    weakName: 0.35,
    searchRadiusM: 500,
  },
}

export const DAY_MS = 86_400_000

export function priorOf(cfg: VenueTruthConfig, source: SourceKind, field: ObservationField) {
  return cfg.sourceFieldPriors[source]?.[field] ?? cfg.sourcePriors[source]
}

export function isVerifyingSource(cfg: VenueTruthConfig, source: SourceKind) {
  return cfg.verifyingSources.includes(source)
}
