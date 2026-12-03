import { Problem } from './common'
import type { RouteDef } from './routes'
import { venueCandidate } from './venue-ingest'
import {
  ClaimVerificationInput,
  ClaimVerificationResponse,
  CompleteVerificationInput,
  EnqueueVerificationInput,
  IngestResponse,
  ResolutionReviewList,
  TaskIdParams,
  VenueDetail,
  VenueListQuery,
  VenueListResponse,
  VenueSlugParams,
  VerificationTask,
  VerificationTaskList,
  VerificationTaskListQuery,
} from './venues'

const p = (description: string) => ({ description, schema: Problem })
const invalid = p('Validation failed')
const unauthenticated = p('Missing or unknown internal token')
const forbidden = p('Token lacks the required role')
const internal = p('Unexpected error')

/** Venue truth routes (Phase 1). Spread into `routes`. */
export const venueRoutes = {
  listVenues: {
    method: 'get',
    path: '/venues',
    operationId: 'listVenues',
    summary: 'Search venues near a point or inside a bounding box',
    tags: ['venues'],
    auth: 'none',
    query: VenueListQuery,
    responses: {
      200: { description: 'One page of venues', schema: VenueListResponse },
      400: invalid,
      500: internal,
    },
  },
  getVenue: {
    method: 'get',
    path: '/venues/{slug}',
    operationId: 'getVenue',
    summary: 'A venue with its computed facts, trust status and source summary',
    tags: ['venues'],
    auth: 'none',
    params: VenueSlugParams,
    responses: {
      200: { description: 'The venue', schema: VenueDetail },
      400: invalid,
      404: p('No such venue'),
      500: internal,
    },
  },
  ingestVenueCandidate: {
    method: 'post',
    path: '/internal/ingest',
    operationId: 'ingestVenueCandidate',
    summary: 'Ingest one venue candidate (crawler); idempotent',
    tags: ['internal'],
    auth: 'service',
    body: venueCandidate,
    responses: {
      200: { description: 'What happened to the candidate', schema: IngestResponse },
      400: invalid,
      401: unauthenticated,
      403: forbidden,
      500: internal,
    },
  },
  listVerificationTasks: {
    method: 'get',
    path: '/internal/verify-queue',
    operationId: 'listVerificationTasks',
    summary: 'Verification tasks, highest priority first',
    tags: ['internal'],
    auth: 'operator',
    query: VerificationTaskListQuery,
    responses: {
      200: { description: 'Tasks', schema: VerificationTaskList },
      400: invalid,
      401: unauthenticated,
      403: forbidden,
      500: internal,
    },
  },
  enqueueVerificationTask: {
    method: 'post',
    path: '/internal/verify-queue',
    operationId: 'enqueueVerificationTask',
    summary: 'Queue a verification task (or raise the priority of the open one)',
    tags: ['internal'],
    auth: 'operator',
    body: EnqueueVerificationInput,
    responses: {
      200: { description: 'The open task', schema: VerificationTask },
      400: invalid,
      401: unauthenticated,
      403: forbidden,
      404: p('No such venue'),
      500: internal,
    },
  },
  claimVerificationTask: {
    method: 'post',
    path: '/internal/verify-queue/claim',
    operationId: 'claimVerificationTask',
    summary: 'Claim the highest-priority open task',
    tags: ['internal'],
    auth: 'operator',
    body: ClaimVerificationInput,
    responses: {
      200: {
        description: 'The claimed task, or null when the queue is empty',
        schema: ClaimVerificationResponse,
      },
      400: invalid,
      401: unauthenticated,
      403: forbidden,
      500: internal,
    },
  },
  completeVerificationTask: {
    method: 'post',
    path: '/internal/verify-queue/{taskId}/complete',
    operationId: 'completeVerificationTask',
    summary: 'Record the answer to a claimed task as observations',
    tags: ['internal'],
    auth: 'operator',
    params: TaskIdParams,
    body: CompleteVerificationInput,
    responses: {
      200: { description: 'The completed task', schema: VerificationTask },
      400: invalid,
      401: unauthenticated,
      403: forbidden,
      404: p('No such task'),
      409: p('Task is not claimed by this operator'),
      500: internal,
    },
  },
  listResolutionReviews: {
    method: 'get',
    path: '/internal/resolution-reviews',
    operationId: 'listResolutionReviews',
    summary: 'Open entity-resolution reviews (ambiguous candidates)',
    tags: ['internal'],
    auth: 'operator',
    responses: {
      200: { description: 'Open reviews', schema: ResolutionReviewList },
      401: unauthenticated,
      403: forbidden,
      500: internal,
    },
  },
} satisfies Record<string, RouteDef>
