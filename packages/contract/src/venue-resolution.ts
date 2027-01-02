import { z } from 'zod'
import { VenueSlug } from './venues'

/*
 * Venue entity resolution at scale (ADR 0037): scored venue pairs, the operator review queue,
 * and reversible merges. Internal (operator tokens); nothing here is public.
 */

/** What the score says about a pair: merge without asking, ask an operator, or leave apart. */
export const VenueMatchBand = z.enum(['auto_merge', 'review', 'distinct'])
export type VenueMatchBand = z.infer<typeof VenueMatchBand>

/**
 * open: waiting for a decision (review band) or for the next dedupe run. merged: the pair
 * was merged (automatically or by an operator). kept_separate: an operator said they are
 * different (also after a split); the pair is never merged automatically again. superseded:
 * a later run scored the pair below the review band, or one side was merged elsewhere.
 */
export const VenueMatchStatus = z.enum(['open', 'merged', 'kept_separate', 'superseded'])
export type VenueMatchStatus = z.infer<typeof VenueMatchStatus>

/** Address ward comparison of the two venues. */
export const WardMatch = z.enum(['same', 'different', 'unknown'])
export type WardMatch = z.infer<typeof WardMatch>

/** The features the score was computed from, for the operator and for labels. */
export const VenueMatchFeatures = z.object({
  /** Metres between the pins; null when either has none. */
  distanceM: z.number().nonnegative().nullable(),
  /** Distance minus both pins' accuracy radii (geocoded pins are coarse). */
  effectiveDistanceM: z.number().nonnegative().nullable(),
  /** Both pins are precise (a surveyed pin or a house/street-level geocode). */
  precisePins: z.boolean(),
  /** Best trigram similarity over the two venues' names, after folding and stop words. */
  nameSimilarity: z.number().min(0).max(1),
  /** One distinctive name holds every token of the other. */
  nameContained: z.boolean(),
  /** A name is only generic words ("San bong mini"). */
  genericName: z.boolean(),
  /** The names carry different numbers ("A1" and "A2"): sibling pitches. */
  numberConflict: z.boolean(),
  sharedPhone: z.boolean(),
  /** Both have numbers and none is shared. */
  phonesDiffer: z.boolean(),
  sharedWebsite: z.boolean(),
  websitesDiffer: z.boolean(),
  /** Jaccard overlap of the pitch types; null when either is unknown. */
  pitchTypeOverlap: z.number().min(0).max(1).nullable(),
  /**
   * The pitch types share none but sit next to each other (5 and 7, 7 and 11): sizes estimated
   * from a mapped outline land one class off. Absent on pairs scored before ADR 0048.
   */
  pitchTypesAdjacent: z.boolean().default(false),
  ward: WardMatch,
  /** Same house number, street and province. Absent on pairs scored before ADR 0089. */
  sameStreetAddress: z.boolean().default(false),
  /** `nameContained` by a name that is more than words of the address. */
  nameContainedDistinct: z.boolean().default(false),
  /** Both names say a sport, and not the same one. */
  differentSports: z.boolean().default(false),
  /** `differentSports`, and one source lists the two as separate places. */
  separateCourts: z.boolean().default(false),
  /** Both are listed separately by one directory (one listing per venue). */
  sameSourceFamily: z.boolean(),
  /**
   * Pitch counts both state as 2 or more: one shared (`same`) or every pair at least 2 apart
   * (`different`); one apart is a counting difference (`unknown`). A count of 1 says little
   * (OpenStreetMap counts each mapped pitch). Absent on pairs scored before ADR 0048.
   */
  pitchCount: z.enum(['same', 'different', 'unknown']).default('unknown'),
})
export type VenueMatchFeatures = z.infer<typeof VenueMatchFeatures>

export const VenueMatchVenue = z.object({
  venueId: z.uuid(),
  slug: VenueSlug,
  name: z.string(),
  /** Set when this venue has since been merged into another one. */
  mergedIntoVenueId: z.uuid().nullable(),
})
export type VenueMatchVenue = z.infer<typeof VenueMatchVenue>

export const VenueMatchPair = z.object({
  id: z.uuid(),
  venueA: VenueMatchVenue,
  venueB: VenueMatchVenue,
  /** Log-odds: the sum of the contributions. */
  score: z.number(),
  /** Logistic of the score (0..1). */
  probability: z.number().min(0).max(1),
  band: VenueMatchBand,
  status: VenueMatchStatus,
  features: VenueMatchFeatures,
  /** Each feature's share of the score (log-odds), named; the bias included. */
  contributions: z.record(z.string(), z.number()),
  /** Rules that kept the pair out of the auto-merge band (e.g. `number_conflict`). */
  vetoes: z.array(z.string()),
  matcherVersion: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
})
export type VenueMatchPair = z.infer<typeof VenueMatchPair>

export const VenueMatchListQuery = z.object({
  status: VenueMatchStatus.default('open'),
  band: VenueMatchBand.default('review'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Opaque, from the previous page. */
  cursor: z.string().max(200).optional(),
})
export type VenueMatchListQuery = z.infer<typeof VenueMatchListQuery>

export const VenueMatchPairList = z.object({
  items: z.array(VenueMatchPair),
  nextCursor: z.string().nullable(),
})
export type VenueMatchPairList = z.infer<typeof VenueMatchPairList>

export const VenueMatchPairParams = z.object({ pairId: z.uuid() })

export const VenueMatchMergeInput = z.object({
  /** The venue that stays; default: the one with more sources, then the older one. */
  intoVenueId: z.uuid().optional(),
  note: z.string().trim().max(500).optional(),
})
export type VenueMatchMergeInput = z.infer<typeof VenueMatchMergeInput>

export const VenueMatchKeepSeparateInput = z.object({
  note: z.string().trim().max(500).optional(),
})
export type VenueMatchKeepSeparateInput = z.infer<typeof VenueMatchKeepSeparateInput>

export const VenueMergeReason = z.enum(['auto_merge', 'operator', 'split'])
export type VenueMergeReason = z.infer<typeof VenueMergeReason>

/** One entry of the append-only merge log. A split undoes exactly one merge. */
export const VenueMergeEvent = z.object({
  id: z.uuid(),
  kind: z.enum(['merge', 'split']),
  /** The venue that was absorbed (merge) or released again (split). */
  fromVenueId: z.uuid(),
  intoVenueId: z.uuid(),
  /** For a split: the merge it undoes. */
  undoesEventId: z.uuid().nullable(),
  pairId: z.uuid().nullable(),
  reason: VenueMergeReason,
  actor: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
})
export type VenueMergeEvent = z.infer<typeof VenueMergeEvent>

export const VenueMergeEventParams = z.object({ eventId: z.uuid() })

export const VenueSplitInput = z.object({
  note: z.string().trim().max(500).optional(),
})
export type VenueSplitInput = z.infer<typeof VenueSplitInput>

export const VenueMatchDecision = z.object({
  pair: VenueMatchPair,
  /** The merge (or split) this decision appended; null when nothing was merged. */
  event: VenueMergeEvent.nullable(),
})
export type VenueMatchDecision = z.infer<typeof VenueMatchDecision>

export const VenueSplitResult = z.object({
  /** The pair the merge came from (kept apart from now on); null for a merge without one. */
  pair: VenueMatchPair.nullable(),
  event: VenueMergeEvent,
})
export type VenueSplitResult = z.infer<typeof VenueSplitResult>

/**
 * Specific refusals (409 conflict unless noted):
 * - venue_match_decided: the pair already has a final decision.
 * - venue_match_stale: one venue was merged elsewhere since the pair was scored.
 * - venue_merge_not_found (404): no merge event with that id.
 * - venue_merge_already_split: the merge was undone before.
 * - venue_match_invalid_survivor (400): intoVenueId is not one of the pair.
 */
export const VenueResolutionProblemCode = z.enum([
  'venue_match_decided',
  'venue_match_stale',
  'venue_merge_not_found',
  'venue_merge_already_split',
  'venue_match_invalid_survivor',
])
export type VenueResolutionProblemCode = z.infer<typeof VenueResolutionProblemCode>
