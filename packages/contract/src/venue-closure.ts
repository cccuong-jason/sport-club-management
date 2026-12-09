import { z } from 'zod'
import { Problem } from './common'
import type { RouteDef } from './routes'

/*
 * Closure hints (ADR 0040): the decision trail behind a venue's `possibly_closed` status.
 * Operator token only.
 */

const Instant = z.iso.datetime({ offset: true })

export const ClosureSignalKind = z.enum([
  'closure_hint',
  'not_seen',
  'opening_hint',
  'checkin',
  'confirmed_match',
  'verified_open',
])
export type ClosureSignalKind = z.infer<typeof ClosureSignalKind>

/** One signal: its kind, the id of its row (change event, item event, observation, match). */
export const ClosureSignalRef = z.object({ kind: ClosureSignalKind, id: z.string(), at: Instant })

/** Independent witness: signals of one source family (or one text), and its weight. */
export const ClosureWitness = z.object({
  family: z.string(),
  weight: z.number().min(0).max(1),
  signals: z.array(ClosureSignalRef),
})

export const VenueClosureDecision = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  outcome: z.enum(['possibly_closed', 'cleared']),
  /** closure_hints (flagged), contradicted (a newer opening, check-in or match), lapsed. */
  reason: z.enum(['closure_hints', 'contradicted', 'lapsed']),
  witnessWeight: z.number().nonnegative(),
  witnesses: z.array(ClosureWitness),
  contradiction: ClosureSignalRef.nullable(),
  windowDays: z.number().int().positive(),
  ruleVersion: z.string(),
  decidedAt: Instant,
})
export type VenueClosureDecision = z.infer<typeof VenueClosureDecision>

export const VenueClosureDecisionList = z.object({
  items: z.array(VenueClosureDecision),
  nextCursor: z.uuid().nullable(),
})
export type VenueClosureDecisionList = z.infer<typeof VenueClosureDecisionList>

export const VenueClosureParams = z.object({ venueId: z.uuid() })

export const VenueClosureListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** The last id of the previous page (newest first). */
  cursor: z.uuid().optional(),
})
export type VenueClosureListQuery = z.infer<typeof VenueClosureListQuery>

const p = (description: string) => ({ description, schema: Problem })

export const venueClosureRoutes = {
  listVenueClosureDecisions: {
    method: 'get',
    path: '/internal/venues/{venueId}/closure-decisions',
    operationId: 'listVenueClosureDecisions',
    summary: 'Why a venue is (or was) possibly closed: its closure decisions, newest first',
    tags: ['internal', 'venues'],
    auth: 'operator',
    params: VenueClosureParams,
    query: VenueClosureListQuery,
    responses: {
      200: { description: 'One page of decisions', schema: VenueClosureDecisionList },
      400: p('Invalid venue id or query (`validation_failed`)'),
      401: p('Missing or unknown internal token (`unauthenticated`)'),
      403: p('Token lacks the operator role (`forbidden`)'),
      404: p('No such venue (`not_found`)'),
      500: p('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
