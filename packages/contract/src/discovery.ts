import { z } from 'zod'
import { AreaCode } from './areas'
import { District, Id, MoneyVnd } from './common'
import { GameFormat, LevelBand, MatchPitchType, MatchPostPublic, SportId } from './matches'
import { GeneratedNameLabel, pitchType, venueSport } from './venue-ingest'
import { Confidence, LatLng, VenueSlug, VenueStatus } from './venues'

/*
 * Discovery (ADR 0027): the read side players use most. Venue search, open-match
 * discovery and opponent suggestions, plus the two club-owned inputs they need
 * (a club's discovery profile and its block list).
 *
 * Query schemas only check types. Semantic limits (radius, box size, time window,
 * price order...) are checked by core so each refusal carries its own problem code
 * (DiscoveryProblemCode) instead of a generic `validation_failed`.
 */

/** Specific problem codes of the discovery routes (the problem+json `code`). */
export const DiscoveryProblemCode = z.enum([
  /** No usable location: lat without lng, a point and a box at once, coordinates out of range. */
  'invalid_location',
  /** radiusM above the route's maximum. */
  'radius_too_large',
  /** A bounding box with inverted corners or zero area. */
  'invalid_bbox',
  /** A bounding box wider or taller than allowed. */
  'bbox_too_large',
  /** `to` not after `from`, or a window that ends in the past. */
  'invalid_time_window',
  /** A time window longer than allowed. */
  'time_window_too_large',
  /** priceMinVnd above priceMaxVnd. */
  'invalid_price_range',
  /** A text query shorter than 2 letters or digits once accents and punctuation are removed. */
  'query_too_short',
  /** A cursor that is malformed, or was issued for a different query. */
  'invalid_cursor',
  /** Opponent suggestions need the club's discovery profile (home location) first. */
  'discovery_profile_required',
  /** A club cannot block itself. */
  'cannot_block_self',
  /** Too many requests from this user or address; see Retry-After. */
  'rate_limited',
])
export type DiscoveryProblemCode = z.infer<typeof DiscoveryProblemCode>

export const DISCOVERY_LIMITS = {
  /** Venue search radius (metres). */
  venueMaxRadiusM: 20_000,
  venueDefaultRadiusM: 5_000,
  /** A map box may span at most this much on each side (degrees, about 55 km). */
  venueMaxBoxDeg: 0.5,
  /** Open-match search radius (metres). */
  matchMaxRadiusM: 30_000,
  matchDefaultRadiusM: 10_000,
  /** Open-match time window. */
  matchMaxWindowDays: 30,
  matchDefaultWindowDays: 14,
  /** Open-match and pin search map box: at most this much on each side (degrees, about 220 km). */
  matchMaxBoxDeg: 2,
  /** Map pins per page (one pin per place). */
  pinPageMax: 500,
  pinPageDefault: 300,
  /** Opponent suggestion radius (metres). */
  opponentMaxRadiusM: 30_000,
  opponentDefaultRadiusM: 10_000,
  pageMax: 50,
  pageDefault: 20,
  opponentMax: 20,
  opponentDefault: 10,
  queryMaxLength: 80,
} as const

const num = () => z.coerce.number().refine(Number.isFinite, 'Expected a finite number')
const int = () => z.coerce.number().int()
const bool = () =>
  z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .or(z.boolean())

/** Venue trust levels a search may require, weakest first. possibly_closed is opt-in. */
export const MinTrust = z.enum(['unverified', 'multi_source', 'verified'])
export type MinTrust = z.infer<typeof MinTrust>

export const VenueSort = z.enum(['relevance', 'distance'])
export type VenueSort = z.infer<typeof VenueSort>

export const VenueSearchQuery = z.object({
  /** Search near a point (with radiusM)... */
  lat: num().optional(),
  lng: num().optional(),
  radiusM: int().optional(),
  /** ...or inside a map box (distances are then from the box centre). */
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
  /** Name search, accent-insensitive ("san bong" finds the accented spelling). */
  q: z.string().max(DISCOVERY_LIMITS.queryMaxLength).optional(),
  pitchType: pitchType.optional(),
  /** Only venues that offer this sport; prices are then that sport's (ADR 0058). */
  sport: venueSport.optional(),
  /**
   * An instant (ISO 8601 with offset). Only venues known to be open then are listed, and
   * the price filter looks at the slot covering that local time (Asia/Ho_Chi_Minh).
   */
  openAt: z.iso.datetime({ offset: true }).optional(),
  priceMinVnd: int().optional(),
  priceMaxVnd: int().optional(),
  minTrust: MinTrust.default('unverified'),
  /** possibly_closed venues are excluded unless this is true. */
  includePossiblyClosed: bool().default(false),
  sort: VenueSort.default('relevance'),
  cursor: z.string().max(600).optional(),
  limit: int().default(DISCOVERY_LIMITS.pageDefault),
})
export type VenueSearchQuery = z.input<typeof VenueSearchQuery>
export type VenueSearchQueryParsed = z.output<typeof VenueSearchQuery>

/** How the relevance score was made (each part 0..1; score is their weighted sum). */
export const VenueRank = z.object({
  score: z.number().min(0).max(1),
  distance: z.number().min(0).max(1),
  trust: z.number().min(0).max(1),
  freshness: z.number().min(0).max(1),
  completeness: z.number().min(0).max(1),
})
export type VenueRank = z.infer<typeof VenueRank>

export const PriceSlot = z.object({
  pitchType,
  sport: venueSport,
  amountVnd: MoneyVnd,
  unit: z.enum(['hour', 'match']),
})

export const VenueSearchItem = z.object({
  slug: VenueSlug,
  /** Empty for a venue nobody named; render `nameLabel` then (ADR 0040). */
  name: z.string(),
  nameLabel: GeneratedNameLabel.nullable(),
  status: VenueStatus,
  location: LatLng,
  district: District.nullable(),
  /** From the search point (or the box centre), metres. */
  distanceM: z.number().int().nonnegative(),
  pitchTypes: z.array(pitchType),
  /** Sports known at the venue (ADR 0058). */
  sports: z.array(venueSport),
  /** Lowest known price, any slot (of the sport asked for, if any). */
  priceFrom: PriceSlot.nullable(),
  /** Lowest price of a slot covering `openAt` (and pitchType), when openAt was given. */
  priceAt: PriceSlot.nullable(),
  confidence: Confidence,
  lastVerifiedAt: z.iso.datetime({ offset: true }).nullable(),
  rank: VenueRank,
})
export type VenueSearchItem = z.infer<typeof VenueSearchItem>

export const VenueSearchResponse = z.object({
  items: z.array(VenueSearchItem),
  nextCursor: z.string().nullable(),
  /** The clock used for freshness; later pages reuse it so the order stays stable. */
  asOf: z.iso.datetime({ offset: true }),
})
export type VenueSearchResponse = z.infer<typeof VenueSearchResponse>

// ---------------------------------------------------------------------------
// Open matches

export const MatchDiscoverySort = z.enum(['soonest', 'distance'])

export const OpenMatchQuery = z.object({
  /** Near a point (with radiusM)... */
  lat: num().optional(),
  lng: num().optional(),
  radiusM: int().optional(),
  /** ...or inside a map box (ADR 0055); distances are then from the box centre. */
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
  /**
   * Only inside this area's outline (ADR 0067), not its box. An area without an outline holds
   * nothing here. A map box is optional then.
   */
  area: AreaCode.optional(),
  /** Kick-off window; defaults to now .. now + 14 days. */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  pitchType: MatchPitchType.optional(),
  /** Only posts of this sport / format (ADR 0052). */
  sport: SportId.optional(),
  format: GameFormat.optional(),
  /** compatible (default for a club): only posts whose level band fits the club's rating. */
  level: z.enum(['compatible', 'any']).default('compatible'),
  /**
   * unplaced: only posts with no position (a free-text pitch), which no map can show, so a
   * map's list can still offer them (ADR 0055). Takes no point or box.
   */
  placement: z.enum(['any', 'unplaced']).default('any'),
  sort: MatchDiscoverySort.default('soonest'),
  cursor: z.string().max(600).optional(),
  limit: int().default(DISCOVERY_LIMITS.pageDefault),
})
export type OpenMatchQuery = z.input<typeof OpenMatchQuery>
export type OpenMatchQueryParsed = z.output<typeof OpenMatchQuery>

/** A rating interval and the level bands it spans. */
export const LevelRange = z.object({
  rating: z.number(),
  deviation: z.number().nonnegative(),
  bandMin: LevelBand,
  bandMax: LevelBand,
  provisional: z.boolean(),
})
export type LevelRange = z.infer<typeof LevelRange>

export const OpenMatchItem = z.object({
  post: MatchPostPublic,
  /** From the search point, when one was given and the pitch location is known. */
  distanceM: z.number().int().nonnegative().nullable(),
  host: z.object({
    level: LevelRange,
    reliability: z.object({
      matches: z.number().int().nonnegative(),
      noShowRate: z.number().min(0).max(1).nullable(),
      lowSample: z.boolean(),
    }),
  }),
  /** Null for anonymous searches; otherwise whether the viewer's level fits the post. */
  levelFit: z
    .object({
      /** The viewer's rating interval overlaps the post's declared bands. */
      declaredBands: z.boolean(),
      /** The viewer's and the host's rating intervals overlap. */
      ratings: z.boolean(),
    })
    .nullable(),
})
export type OpenMatchItem = z.input<typeof OpenMatchItem>

export const OpenMatchResponse = z.object({
  items: z.array(OpenMatchItem),
  nextCursor: z.string().nullable(),
  asOf: z.iso.datetime({ offset: true }),
  /** The viewer club's level, when personalised. */
  viewerLevel: LevelRange.nullable(),
})
export type OpenMatchResponse = z.input<typeof OpenMatchResponse>

// ---------------------------------------------------------------------------
// Open-game map pins (ADR 0055): one pin per place for the map-first Games page

export const OpenMatchPinQuery = z.object({
  /** The map box, required (core refuses a pin search without one: `invalid_location`). */
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
  /**
   * Only inside this area's outline (ADR 0067), not its box. An area without an outline holds
   * nothing here. A map box is optional then.
   */
  area: AreaCode.optional(),
  /** Same filters and defaults as OpenMatchQuery, so the pins and the list agree. */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  pitchType: MatchPitchType.optional(),
  sport: SportId.optional(),
  format: GameFormat.optional(),
  level: z.enum(['compatible', 'any']).default('compatible'),
  cursor: z.string().max(600).optional(),
  limit: int().default(DISCOVERY_LIMITS.pinPageDefault),
})
export type OpenMatchPinQuery = z.input<typeof OpenMatchPinQuery>
export type OpenMatchPinQueryParsed = z.output<typeof OpenMatchPinQuery>

/** The soonest open game at a place: enough for the map popup. */
export const OpenMatchPinNext = z.object({
  postId: Id,
  hostClubName: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  /** Taking the game closes at this time (the accept cut-off). */
  acceptBy: z.iso.datetime({ offset: true }),
  sport: SportId,
  pitchType: MatchPitchType.nullable(),
  /** What the guest team pays toward the pitch; null when the post has no pitch fee. */
  guestFee: MoneyVnd.nullable(),
  levelMin: LevelBand,
  levelMax: LevelBand,
})
export type OpenMatchPinNext = z.infer<typeof OpenMatchPinNext>

export const OpenMatchPin = z.object({
  /**
   * Stable per place: `v:<venueId>` for a directory venue, `p:<lat>,<lng>` (4 decimals,
   * about 11 m) for a free-text venue with a position.
   */
  key: z.string().min(3).max(80),
  venueId: Id.nullable(),
  /** Trust status of a directory venue; null for a free-text venue. */
  venueStatus: VenueStatus.nullable(),
  /** Empty for an unnamed directory venue. */
  venueName: z.string(),
  location: LatLng,
  /** Open games at this place in the window. */
  count: z.number().int().positive(),
  /** Games per sport, most first (ties by sport id). */
  sports: z.array(z.object({ sport: SportId, count: z.number().int().positive() })).min(1),
  /** Null for anonymous searches; otherwise whether any game here fits the viewer's level. */
  fitsLevel: z.boolean().nullable(),
  next: OpenMatchPinNext,
})
export type OpenMatchPin = z.infer<typeof OpenMatchPin>

export const OpenMatchPinResponse = z.object({
  /** Soonest next game first. */
  pins: z.array(OpenMatchPin),
  nextCursor: z.string().nullable(),
  asOf: z.iso.datetime({ offset: true }),
  /** Games matching the filters (any place) that have no position and so cannot be pinned. */
  unplaced: z.number().int().nonnegative(),
})
export type OpenMatchPinResponse = z.infer<typeof OpenMatchPinResponse>

// ---------------------------------------------------------------------------
// Map places (ADR 0055): the Games map's search field, wards and venues by name

export const MapPlaceQuery = z.object({
  /** Accent-insensitive name text (at least 2 letters or digits: `query_too_short`). */
  q: z.string().max(DISCOVERY_LIMITS.queryMaxLength),
  /** Rank by distance from here (the map centre, not the player's position). */
  lat: num().optional(),
  lng: num().optional(),
  limit: int().default(8),
})
export type MapPlaceQuery = z.input<typeof MapPlaceQuery>
export type MapPlaceQueryParsed = z.output<typeof MapPlaceQuery>

export const MapPlace = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ward'),
    /** `<provinceId>/<wardSlug>` (ADR 0046 ward list), or `<provinceId>/<code>` with a code. */
    id: z.string().min(3).max(160),
    /** Its GSO code (ADR 0067), for the area's outline and games; null while there is no map of it. */
    code: AreaCode.nullable(),
    provinceId: z.string(),
    name: z.string(),
    /** The middle of the ward, or of its placed venues without a code. */
    location: LatLng,
    venueCount: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal('venue'),
    id: Id,
    /** Empty for a venue nobody named; render `nameLabel` then (ADR 0040). */
    name: z.string(),
    nameLabel: GeneratedNameLabel.nullable(),
    status: VenueStatus,
    location: LatLng,
  }),
])
export type MapPlace = z.infer<typeof MapPlace>

export const MapPlaceList = z.object({ items: z.array(MapPlace) })
export type MapPlaceList = z.infer<typeof MapPlaceList>

// ---------------------------------------------------------------------------
// Opponent suggestions

/**
 * Why a club is suggested. `unpaid_obligation` is a warning, not a recommendation: the club
 * has settlement obligations unpaid past due, which lowers its score (ADR 0031).
 */
export const SuggestionReason = z.enum([
  'level_match',
  'nearby',
  'reliable',
  'recently_active',
  'unpaid_obligation',
])
export type SuggestionReason = z.infer<typeof SuggestionReason>

export const OpponentQuery = z.object({
  radiusM: int().optional(),
  pitchType: MatchPitchType.optional(),
  limit: int().default(DISCOVERY_LIMITS.opponentDefault),
})
export type OpponentQuery = z.input<typeof OpponentQuery>
export type OpponentQueryParsed = z.output<typeof OpponentQuery>

export const OpponentSuggestion = z.object({
  club: z.object({ id: Id, name: z.string() }),
  /** Rounded to 100 m: a club's home ground is never given out as coordinates. */
  distanceM: z.number().int().nonnegative(),
  areaLabel: z.string().nullable(),
  pitchTypes: z.array(MatchPitchType),
  level: LevelRange,
  reliability: z.object({
    matches: z.number().int().nonnegative(),
    noShowRate: z.number().min(0).max(1).nullable(),
    lateCancelRate: z.number().min(0).max(1).nullable(),
    lowSample: z.boolean(),
  }),
  /** Settlement obligations unpaid past due (public reputation, ADR 0031). */
  settlement: z.object({
    unpaidObligationsCount: z.number().int().nonnegative(),
    oldestOverdueDays: z.number().int().nonnegative().nullable(),
  }),
  /** Day precision. */
  lastActiveOn: z.iso.date().nullable(),
  score: z.number().min(0).max(1),
  reasons: z.array(SuggestionReason),
})
export type OpponentSuggestion = z.infer<typeof OpponentSuggestion>

export const OpponentSuggestionList = z.object({
  items: z.array(OpponentSuggestion),
  viewerLevel: LevelRange,
})
export type OpponentSuggestionList = z.infer<typeof OpponentSuggestionList>

// ---------------------------------------------------------------------------
// Club discovery profile and blocks (club-owned inputs)

export const DiscoveryProfileInput = z.object({
  /** Opt in to opponent suggestions for other clubs. */
  discoverable: z.boolean(),
  /** The club's usual pitch. Never shown to other clubs, only distances to it. */
  home: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  /** Free text such as a district name, shown to other clubs. */
  areaLabel: z.string().trim().min(1).max(120).nullish(),
  pitchTypes: z.array(MatchPitchType).max(4).default([]),
})
export type DiscoveryProfileInput = z.input<typeof DiscoveryProfileInput>

export const DiscoveryProfile = z.object({
  clubId: Id,
  discoverable: z.boolean(),
  home: z.object({ lat: z.number(), lng: z.number() }),
  areaLabel: z.string().nullable(),
  pitchTypes: z.array(MatchPitchType),
  updatedAt: z.iso.datetime({ offset: true }),
})
export type DiscoveryProfile = z.infer<typeof DiscoveryProfile>

export const ClubBlock = z.object({
  blockedClubId: Id,
  /** Null when the blocked club is not public. */
  blockedClubName: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
})
export type ClubBlock = z.infer<typeof ClubBlock>

export const ClubBlockList = z.object({ items: z.array(ClubBlock) })

export const ClubBlockParams = z.object({ clubId: Id, blockedClubId: Id })
