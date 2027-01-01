import type { z } from 'zod'
import { Problem } from './common'
import { HealthResponse } from './health'
import { venueRoutes } from './venue-routes'
import { venueVerificationRoutes } from './venue-verification-routes'
import { inquiryAgentRoutes } from './inquiry-agent-routes'
import { matchRoutes } from './matches-routes'
import { settlementRoutes } from './settlement-routes'
import { resultDisputeRoutes } from './result-dispute-routes'
import { areaRoutes } from './areas-routes'
import { meetingPointRoutes } from './meeting-point'
import { playedWardsRoutes } from './played-wards'
import { discoveryRoutes } from './discovery-routes'
import { externalGameRoutes } from './external-games-routes'
import { gameRoutes } from './games-routes'
import { notificationRoutes } from './notification-routes'
import { opsRoutes } from './ops-routes'
import { socialRoutes } from './social-routes'
import { crawlCoverageRoutes } from './crawl-coverage-routes'
import { crawlVerificationRoutes } from './crawl-verification-routes'
import { venueClosureRoutes } from './venue-closure'
import { venueResolutionRoutes } from './venue-resolution-routes'
import { playerCardRoutes } from './player-card-routes'
import { phoneVerificationRoutes } from './phone-verification'
import { meRoutes } from './me'
import { scheduleRoutes } from './schedule-routes'
import { seoPageRoutes } from './seo-pages-routes'
import { opsPortalRoutes } from './ops-portal-routes'

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

export type RouteDef = {
  method: HttpMethod
  /** OpenAPI path template, e.g. /v1/clubs/{clubId}/events */
  path: string
  operationId: string
  summary: string
  tags: string[]
  /**
   * none: public; user: Clerk session; service/operator: internal bearer tokens; staff: a Clerk
   * session of a staff member or an operator token (ADR 0044), at least `staffRole`.
   */
  auth: 'none' | 'user' | 'service' | 'operator' | 'staff'
  staffRole?: 'viewer' | 'operator' | 'admin'
  params?: z.ZodObject
  query?: z.ZodObject
  body?: z.ZodType
  responses: Record<number, { description: string; schema?: z.ZodType }>
}

const problemResponses = {
  400: { description: 'Validation failed', schema: Problem },
  500: { description: 'Unexpected error', schema: Problem },
} as const

/**
 * The single list of HTTP routes the API exposes. apps/api mounts handlers by
 * operationId; the OpenAPI document is generated from this list.
 */
export const routes = {
  health: {
    method: 'get',
    path: '/health',
    operationId: 'health',
    summary: 'Liveness probe',
    tags: ['system'],
    auth: 'none',
    responses: {
      200: { description: 'Service is up', schema: HealthResponse },
      500: problemResponses[500],
    },
  },
  ...venueRoutes,
  ...venueVerificationRoutes,
  ...inquiryAgentRoutes,
  ...matchRoutes,
  ...settlementRoutes,
  ...resultDisputeRoutes,
  ...discoveryRoutes,
  ...areaRoutes,
  ...meetingPointRoutes,
  ...playedWardsRoutes,
  ...gameRoutes,
  ...externalGameRoutes,
  ...notificationRoutes,
  ...opsRoutes,
  ...socialRoutes,
  ...crawlCoverageRoutes,
  ...crawlVerificationRoutes,
  ...venueResolutionRoutes,
  ...venueClosureRoutes,
  ...playerCardRoutes,
  ...meRoutes,
  ...scheduleRoutes,
  ...phoneVerificationRoutes,
  ...seoPageRoutes,
  ...opsPortalRoutes,
} satisfies Record<string, RouteDef>

export type RouteName = keyof typeof routes
