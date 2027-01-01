import { z } from 'zod'
import { Problem } from './common'
import type { RouteDef } from './routes'

/** What the whole product has (ADR 0085). Counts only: nothing here is about a person, a club or a place. */
export const PublicStats = z.object({
  /** Games and club matches that were not cancelled, are over, and had at least two people in them. */
  gamesFinished: z.number().int().nonnegative(),
  /** Venues the public map shows. */
  venues: z.number().int().nonnegative(),
  /** Provinces in the list of areas; 0 while that list is not loaded. */
  provinces: z.number().int().nonnegative(),
})
export type PublicStats = z.infer<typeof PublicStats>

const problem = (description: string) => ({ description, schema: Problem })

export const publicStatsRoutes = {
  getPublicStats: {
    method: 'get',
    path: '/v1/stats',
    operationId: 'getPublicStats',
    summary: 'Finished games, venues on the map and provinces. Up to ten minutes old',
    tags: ['system'],
    auth: 'none',
    responses: {
      200: { description: 'Three counts', schema: PublicStats },
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
