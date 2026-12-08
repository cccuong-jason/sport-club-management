import { Problem } from './common'
import type { RouteDef } from './routes'
import {
  VenueMatchDecision,
  VenueMatchKeepSeparateInput,
  VenueMatchListQuery,
  VenueMatchMergeInput,
  VenueMatchPairList,
  VenueMatchPairParams,
  VenueMergeEventParams,
  VenueSplitInput,
  VenueSplitResult,
} from './venue-resolution'

const p = (description: string) => ({ description, schema: Problem })
const tokenProblems = {
  401: p('Missing or unknown internal token (`unauthenticated`)'),
  403: p('Token lacks the operator role (`forbidden`)'),
  500: p('Unexpected error'),
}

/**
 * The venue match review queue (ADR 0037): pairs the matcher could not settle, decided by an
 * operator; every decision is also stored as a label for the evaluation set. Operator token
 * only. Spread into `routes`.
 */
export const venueResolutionRoutes = {
  listVenueMatches: {
    method: 'get',
    path: '/internal/venue-matches',
    operationId: 'listVenueMatches',
    summary: 'Scored venue pairs, by default the open ones that need a review, best score first',
    tags: ['internal', 'venues'],
    auth: 'operator',
    query: VenueMatchListQuery,
    responses: {
      200: { description: 'One page of pairs', schema: VenueMatchPairList },
      400: p('Invalid query or cursor (`validation_failed`)'),
      ...tokenProblems,
    },
  },
  mergeVenueMatch: {
    method: 'post',
    path: '/internal/venue-matches/{pairId}/merge',
    operationId: 'mergeVenueMatch',
    summary: 'The two venues are one: merge them (reversible with a split)',
    tags: ['internal', 'venues'],
    auth: 'operator',
    params: VenueMatchPairParams,
    body: VenueMatchMergeInput,
    responses: {
      200: { description: 'The decided pair and the merge event', schema: VenueMatchDecision },
      400: p('Invalid body or a survivor outside the pair (`validation_failed`)'),
      404: p('No such pair (`not_found`)'),
      409: p('Already decided (`venue_match_decided`) or a venue changed (`venue_match_stale`)'),
      ...tokenProblems,
    },
  },
  keepVenueMatchSeparate: {
    method: 'post',
    path: '/internal/venue-matches/{pairId}/keep-separate',
    operationId: 'keepVenueMatchSeparate',
    summary: 'The two venues are different: never merge them automatically',
    tags: ['internal', 'venues'],
    auth: 'operator',
    params: VenueMatchPairParams,
    body: VenueMatchKeepSeparateInput,
    responses: {
      200: { description: 'The decided pair', schema: VenueMatchDecision },
      400: p('Invalid body (`validation_failed`)'),
      404: p('No such pair (`not_found`)'),
      409: p('Already decided (`venue_match_decided`)'),
      ...tokenProblems,
    },
  },
  splitVenueMerge: {
    method: 'post',
    path: '/internal/venue-merges/{eventId}/split',
    operationId: 'splitVenueMerge',
    summary: 'Undo one merge: the absorbed venue is separate again, and the pair is kept apart',
    tags: ['internal', 'venues'],
    auth: 'operator',
    params: VenueMergeEventParams,
    body: VenueSplitInput,
    responses: {
      200: { description: 'The pair and the split event', schema: VenueSplitResult },
      400: p('Invalid body (`validation_failed`)'),
      404: p('No such merge (`venue_merge_not_found`)'),
      409: p('Already undone (`venue_merge_already_split`)'),
      ...tokenProblems,
    },
  },
} satisfies Record<string, RouteDef>
