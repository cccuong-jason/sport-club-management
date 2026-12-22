import { z } from 'zod'
import { District } from './common'
import {
  courtCover,
  courtSurface,
  GeneratedNameLabel,
  observationField,
  openingHoursValue,
  pitchType,
  sourceKind,
  VenueNameSource,
  venueSport,
} from './venue-ingest'

/*
 * Venue truth: public read API and the internal (service/operator) API.
 * Public responses carry computed facts with their trust signals, never raw
 * evidence keys, reporter ids or source refs.
 */

/**
 * Trust status of a venue as a whole.
 * - verified: confirmed by a Zalo inquiry, a player check-in, the owner or an operator recently.
 * - multi_source: at least two independent sources agree on where it is.
 * - unverified: one source, or sources that do not agree.
 * - possibly_closed: closure reports, an unreachable phone, or no recent activity.
 * - owner_claimed: a signed-in owner proved control of the venue's listed Zalo or phone (ADR 0028);
 *   ranks below possibly_closed and above verified.
 */
export const VenueStatus = z.enum([
  'verified',
  'multi_source',
  'unverified',
  'possibly_closed',
  'owner_claimed',
])
export type VenueStatus = z.infer<typeof VenueStatus>

export const VenueSlug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(120)

/** 0..1 */
export const Confidence = z.number().min(0).max(1)

/** Any JSON value; for facts it has the shape of the ingest value for that field. */
export const JsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValue),
    z.record(z.string(), JsonValue),
  ]),
)

const coerceNumber = (min: number, max: number) => z.coerce.number().min(min).max(max)

export const MAX_VENUE_RADIUS_M = 20_000

export const VenueListQuery = z
  .object({
    lat: coerceNumber(-90, 90).optional(),
    lng: coerceNumber(-180, 180).optional(),
    radiusM: z.coerce.number().int().min(50).max(MAX_VENUE_RADIUS_M).optional(),
    minLat: coerceNumber(-90, 90).optional(),
    minLng: coerceNumber(-180, 180).optional(),
    maxLat: coerceNumber(-90, 90).optional(),
    maxLng: coerceNumber(-180, 180).optional(),
    pitchType: pitchType.optional(),
    /** Only venues that offer this sport (ADR 0058). */
    sport: venueSport.optional(),
    status: VenueStatus.optional(),
    priceMinVnd: z.coerce.number().int().nonnegative().optional(),
    priceMaxVnd: z.coerce.number().int().nonnegative().optional(),
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .superRefine((q, ctx) => {
    const near = [q.lat, q.lng].filter((v) => v !== undefined).length
    const box = [q.minLat, q.minLng, q.maxLat, q.maxLng].filter((v) => v !== undefined).length
    if (near === 0 && box === 0) {
      ctx.addIssue({ code: 'custom', path: ['lat'], message: 'Give lat/lng or a bounding box' })
    }
    if (near > 0 && box > 0) {
      ctx.addIssue({ code: 'custom', path: ['minLat'], message: 'Give lat/lng or a box, not both' })
    }
    if (near === 1)
      ctx.addIssue({ code: 'custom', path: ['lng'], message: 'lat and lng go together' })
    if (box > 0 && box < 4) {
      ctx.addIssue({ code: 'custom', path: ['maxLat'], message: 'A box needs all four corners' })
    }
    if (box === 4 && (q.minLat! > q.maxLat! || q.minLng! > q.maxLng!)) {
      ctx.addIssue({ code: 'custom', path: ['minLat'], message: 'Box corners are inverted' })
    }
    if (
      q.priceMinVnd !== undefined &&
      q.priceMaxVnd !== undefined &&
      q.priceMinVnd > q.priceMaxVnd
    ) {
      ctx.addIssue({ code: 'custom', path: ['priceMinVnd'], message: 'priceMinVnd > priceMaxVnd' })
    }
  })
export type VenueListQuery = z.infer<typeof VenueListQuery>

/** What is known about one sport at a venue; null for what no source says (ADR 0058). */
export const VenueSportInfo = z.object({
  sport: venueSport,
  courts: z.number().int().positive().nullable(),
  surface: courtSurface.nullable(),
  cover: courtCover.nullable(),
  /** The sport's own hours; null when only the venue's hours are known. */
  hours: openingHoursValue.nullable(),
})
export type VenueSportInfo = z.infer<typeof VenueSportInfo>

export const LatLng = z.object({ lat: z.number(), lng: z.number() })

/**
 * The venue's name (ADR 0040): `name` is a source's name when `nameSource` is `observed`. For a
 * venue nobody named it is empty and clients render `nameLabel` (a `VenueName.generated`
 * message key with its place) instead.
 */
const nameFields = {
  name: z.string(),
  nameSource: VenueNameSource,
  nameLabel: GeneratedNameLabel.nullable(),
}

export const VenueSummary = z.object({
  slug: VenueSlug,
  ...nameFields,
  status: VenueStatus,
  location: LatLng.nullable(),
  district: District.nullable(),
  /** Present when searching near a point. */
  distanceM: z.number().int().nonnegative().nullable(),
  pitchTypes: z.array(pitchType),
  /** Sports known at the venue (ADR 0058). */
  sports: z.array(venueSport),
  /** Lowest known price (any slot; of the sport asked for, if any), integer VND. */
  priceFrom: z
    .object({ amountVnd: z.number().int().nonnegative(), unit: z.enum(['hour', 'match']) })
    .nullable(),
  confidence: Confidence,
  lastVerifiedAt: z.iso.datetime({ offset: true }).nullable(),
})
export type VenueSummary = z.infer<typeof VenueSummary>

export const VenueListResponse = z.object({
  items: z.array(VenueSummary),
  nextCursor: z.string().nullable(),
})
export type VenueListResponse = z.infer<typeof VenueListResponse>

/**
 * One computed fact. Public by design (owner decisions, ADR 0015): `photo` values are the
 * original public image URL (not re-hosted); `phone` and `zalo` are business contact details
 * shown on the venue detail only, never in lists.
 */
export const VenueFact = z.object({
  field: observationField,
  /** Distinguishes several facts of one field (price slots, photos); null otherwise. */
  key: z.string().nullable(),
  value: JsonValue,
  confidence: Confidence,
  lastVerifiedAt: z.iso.datetime({ offset: true }).nullable(),
  supportingSources: z.number().int().nonnegative(),
  conflicting: z.boolean(),
})
export type VenueFact = z.infer<typeof VenueFact>

export const VenueDetail = z.object({
  slug: VenueSlug,
  ...nameFields,
  status: VenueStatus,
  location: LatLng.nullable(),
  confidence: Confidence,
  lastVerifiedAt: z.iso.datetime({ offset: true }).nullable(),
  /** What is known per sport (ADR 0058), read from `facts`. */
  sports: z.array(VenueSportInfo),
  facts: z.array(VenueFact),
  /** How many distinct references each kind of source contributed. */
  sources: z.array(z.object({ source: sourceKind, count: z.number().int().positive() })),
  updatedAt: z.iso.datetime({ offset: true }),
})
export type VenueDetail = z.infer<typeof VenueDetail>

export const VenueSlugParams = z.object({ slug: VenueSlug })

// ---------------------------------------------------------------------------
// Internal API (service token / operator token)

export const IngestOutcome = z.enum(['created', 'matched', 'updated', 'unchanged', 'ambiguous'])
export type IngestOutcome = z.infer<typeof IngestOutcome>

export const IngestResponse = z.object({
  outcome: IngestOutcome,
  /** Null when the candidate is held for review (ambiguous). */
  venueId: z.uuid().nullable(),
  slug: VenueSlug.nullable(),
  insertedObservations: z.number().int().nonnegative(),
  reviewId: z.uuid().nullable(),
})
export type IngestResponse = z.infer<typeof IngestResponse>

export const VerificationTaskKind = z.enum(['zalo_inquiry', 'checkin_request', 'operator_review'])
export type VerificationTaskKind = z.infer<typeof VerificationTaskKind>

export const VerificationTaskStatus = z.enum(['open', 'claimed', 'done', 'cancelled'])
export type VerificationTaskStatus = z.infer<typeof VerificationTaskStatus>

export const VerificationOutcome = z.enum([
  'answered',
  'unreachable',
  'no_answer',
  'not_applicable',
])
export type VerificationOutcome = z.infer<typeof VerificationOutcome>

export const VerificationTask = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  venueSlug: VenueSlug,
  venueName: z.string(),
  kind: VerificationTaskKind,
  /** The fact to check; null means the venue as a whole. */
  field: observationField.nullable(),
  status: VerificationTaskStatus,
  priority: z.number().nonnegative(),
  claimedBy: z.string().nullable(),
  claimExpiresAt: z.iso.datetime({ offset: true }).nullable(),
  outcome: VerificationOutcome.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  completedAt: z.iso.datetime({ offset: true }).nullable(),
})
export type VerificationTask = z.infer<typeof VerificationTask>

export const VerificationTaskListQuery = z.object({
  status: VerificationTaskStatus.optional(),
  kind: VerificationTaskKind.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type VerificationTaskListQuery = z.infer<typeof VerificationTaskListQuery>

export const VerificationTaskList = z.object({ items: z.array(VerificationTask) })

export const EnqueueVerificationInput = z.object({
  venueSlug: VenueSlug,
  kind: VerificationTaskKind,
  field: observationField.nullable().default(null),
  /** How much players want this venue (searches, views); defaults to the venue's own weight. */
  demandWeight: z.number().positive().max(1000).optional(),
})
export type EnqueueVerificationInput = z.infer<typeof EnqueueVerificationInput>

export const ClaimVerificationInput = z.object({
  kinds: z.array(VerificationTaskKind).min(1).optional(),
})
export type ClaimVerificationInput = z.infer<typeof ClaimVerificationInput>

export const ClaimVerificationResponse = z.object({ task: VerificationTask.nullable() })

/** One answered fact. `value` has the ingest shape for `field` (validated server-side). */
export const VerificationAnswer = z.object({
  field: observationField,
  value: JsonValue,
  evidenceKey: z.string().max(1024).nullish(),
})
export type VerificationAnswer = z.infer<typeof VerificationAnswer>

export const CompleteVerificationInput = z
  .object({
    outcome: VerificationOutcome,
    /** When the answer was given; defaults to now. */
    answeredAt: z.iso.datetime({ offset: true }).optional(),
    /** The player who checked in (checkin_request). */
    reporterUserId: z.uuid().nullish(),
    answers: z.array(VerificationAnswer).max(50).default([]),
  })
  .refine((v) => v.outcome !== 'answered' || v.answers.length > 0, {
    message: 'An answered task needs at least one answer',
    path: ['answers'],
  })
export type CompleteVerificationInput = z.infer<typeof CompleteVerificationInput>

export const TaskIdParams = z.object({ taskId: z.uuid() })

export const ResolutionReview = z.object({
  id: z.uuid(),
  source: sourceKind,
  candidateName: z.string(),
  candidateVenues: z.array(
    z.object({
      venueId: z.uuid(),
      slug: VenueSlug,
      name: z.string(),
      distanceM: z.number().nullable(),
      nameSimilarity: z.number().min(0).max(1),
      sharedPhone: z.boolean(),
    }),
  ),
  status: z.enum(['open', 'matched', 'new', 'dismissed']),
  createdAt: z.iso.datetime({ offset: true }),
})
export type ResolutionReview = z.infer<typeof ResolutionReview>

export const ResolutionReviewList = z.object({ items: z.array(ResolutionReview) })
