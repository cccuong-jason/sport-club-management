import { z } from 'zod'
import { MapAreaKind } from './areas'
import { District, Id, Problem } from './common'
import type { RouteDef } from './routes'
import { GeneratedNameLabel, venueSport } from './venue-ingest'
import { LatLng, VenueSlug, VenueStatus } from './venues'

/*
 * A fair meeting point (ADR 0075): two to four people, each an area, and the venues where the one
 * who travels longest travels least. Areas come in a request body and are kept nowhere.
 */

export const MEETING_LIMITS = {
  minPeople: 2,
  maxPeople: 4,
  proposals: 3,
  /** Two people further apart than this do not meet for a game (straight line). */
  maxApartM: 80_000,
  /** Decimals a picked place may have: a cell of about a kilometre. Finer ones are refused. */
  decimals: 2,
} as const

const coarse = (min: number, max: number) =>
  z
    .number()
    .min(min)
    .max(max)
    .refine(
      (v) => Number(v.toFixed(MEETING_LIMITS.decimals)) === v,
      `Expected at most ${MEETING_LIMITS.decimals} decimals`,
    )

/** Where somebody sets out: a ward by its GSO code, or a place picked on the map, rounded. */
export const MeetingStart = z.union([
  z.strictObject({ ward: z.string().regex(/^\d{5}$/, 'Expected a ward code: 5 digits') }),
  z.strictObject({ lat: coarse(8, 24), lng: coarse(102, 118) }),
])
export type MeetingStart = z.infer<typeof MeetingStart>

export const MeetingInput = z.strictObject({
  sport: venueSport,
  /** No names: the answer keeps this order. */
  from: z.array(MeetingStart).min(MEETING_LIMITS.minPeople).max(MEETING_LIMITS.maxPeople),
})
export type MeetingInput = z.infer<typeof MeetingInput>

export const MeetingTrip = z.object({
  /** Along the roads by motorbike with `by: route`, else in a straight line. */
  metres: z.number().int().nonnegative(),
  /** An estimate without traffic: say "about". Null without a router, never made up. */
  minutes: z.number().int().positive().nullable(),
})
export type MeetingTrip = z.infer<typeof MeetingTrip>

export const MeetingProposal = z.object({
  venue: z.object({
    id: Id,
    slug: VenueSlug,
    name: z.string(),
    nameLabel: GeneratedNameLabel.nullable(),
    status: VenueStatus,
    location: LatLng,
    district: District.nullable(),
    /** The unit it stands in; null outside every outline. */
    ward: z.object({ code: z.string(), kind: MapAreaKind, name: z.string() }).nullable(),
  }),
  /** One per person, in the order of `from`. */
  trips: z.array(MeetingTrip),
  /** Public games of the chosen sport with a free place there, in the next 14 days. */
  openGames: z.number().int().nonnegative(),
})
export type MeetingProposal = z.infer<typeof MeetingProposal>

export const MeetingView = z.object({
  /** `route`: minutes from our own router. `distance`: straight lines, no minutes. */
  by: z.enum(['route', 'distance']),
  /** The point each person was taken to set out from, in the order of `from`. */
  starts: z.array(LatLng),
  /** Best first, at most three; empty when no venue of the sport is near. */
  proposals: z.array(MeetingProposal).max(MEETING_LIMITS.proposals),
  attribution: z.object({ text: z.string(), license: z.string(), url: z.string() }),
})
export type MeetingView = z.infer<typeof MeetingView>

/** Specific problem codes of the meeting point. */
export const MeetingProblemCode = z.enum([
  /** No such ward, or OpenStreetMap has no outline of it. */
  'ward_unplaced',
  /** Two people are more than `maxApartM` apart. */
  'too_far_apart',
])
export type MeetingProblemCode = z.infer<typeof MeetingProblemCode>

const problem = (description: string) => ({ description, schema: Problem })

export const meetingPointRoutes = {
  findMeetingPoint: {
    method: 'post',
    path: '/v1/map/meeting-points',
    operationId: 'findMeetingPoint',
    summary:
      'Venues that are fair to two to four people: the longest trip is shortest. Areas are not kept',
    tags: ['map'],
    auth: 'none',
    body: MeetingInput,
    responses: {
      200: { description: 'Up to three venues, best first; never cached', schema: MeetingView },
      400: problem('`validation_failed` or `too_far_apart`'),
      404: problem('`ward_unplaced`'),
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
