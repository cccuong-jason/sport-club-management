import { z } from 'zod'
import { AreaCode, AreaList, AreaListQuery, AreaOutline, RouteInput, RouteView } from './areas'
import { Problem } from './common'
import type { RouteDef } from './routes'

const problem = (description: string) => ({ description, schema: Problem })
const invalid = problem('Validation failed (`validation_failed`)')
const limited = problem('Too many requests (`rate_limited`); see Retry-After')
const internal = problem('Unexpected error')

/** Areas and the way to a pitch (ADR 0067). Spread into `routes`. */
export const areaRoutes = {
  listAreas: {
    method: 'get',
    path: '/v1/map/areas',
    operationId: 'listAreas',
    summary: 'The 34 provinces, or the wards, communes and special zones of one',
    tags: ['map'],
    auth: 'none',
    query: AreaListQuery,
    responses: {
      200: { description: 'By code', schema: AreaList },
      400: invalid,
      429: limited,
      500: internal,
    },
  },
  getAreaOutline: {
    method: 'get',
    path: '/v1/map/areas/{code}',
    operationId: 'getAreaOutline',
    summary: 'The outline of a province or unit by GSO code (null where OpenStreetMap has none)',
    tags: ['map'],
    auth: 'none',
    params: z.object({ code: AreaCode }),
    query: z.object({
      /** The version the client knows; a match is cached for good. */
      v: z.string().max(64).optional(),
    }),
    responses: {
      200: { description: 'The area, its outline and its neighbours', schema: AreaOutline },
      400: invalid,
      404: problem('No such unit (`not_found`)'),
      429: limited,
      500: internal,
    },
  },
  findRoute: {
    method: 'post',
    path: '/v1/map/routes',
    operationId: 'findRoute',
    summary:
      'The way by motorbike from a rounded position to a game or venue. The position is not kept',
    tags: ['map'],
    auth: 'none',
    body: RouteInput,
    responses: {
      200: { description: 'Metres, the line and the main roads', schema: RouteView },
      400: invalid,
      404: problem('`not_found`, `destination_unplaced` or `no_route`'),
      429: limited,
      500: internal,
      503: problem('No router, or it does not answer (`router_unavailable`)'),
    },
  },
} satisfies Record<string, RouteDef>
