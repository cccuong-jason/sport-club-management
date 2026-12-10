import { Problem } from './common'
import {
  AreaPage,
  AreaPageQuery,
  ProvincePageParams,
  VenuePage,
  VenuePageQuery,
  VenuePageRedirect,
  WardPageParams,
} from './seo-pages'
import { VenueSlugParams } from './venues'
import type { RouteDef } from './routes'

/*
 * Public SEO page payloads (ADR 0043). Cacheable by shared caches, with a weak ETag
 * (If-None-Match answers 304), and limited per address like discovery.
 */

const problem = (description: string) => ({ description, schema: Problem })
const publicProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  429: problem('Too many requests (`rate_limited`)'),
  500: problem('Unexpected error'),
}

export const seoPageRoutes = {
  getVenuePage: {
    method: 'get',
    path: '/pages/venues/{slug}',
    operationId: 'getVenuePage',
    summary: 'Venue page payload: trusted facts, attribution, nearby venues, robots, JSON-LD',
    tags: ['pages'],
    auth: 'none',
    params: VenueSlugParams,
    query: VenuePageQuery,
    responses: {
      200: { description: 'The page (304 when If-None-Match matches)', schema: VenuePage },
      301: {
        description: 'A former slug or a merged venue; `Location` is the canonical page',
        schema: VenuePageRedirect,
      },
      404: problem('Unknown slug (`not_found`)'),
      ...publicProblems,
    },
  },
  getProvincePage: {
    method: 'get',
    path: '/pages/areas/{province}',
    operationId: 'getProvincePage',
    summary: 'Football pitches in a province: counts, price range, venues, nearby provinces',
    tags: ['pages'],
    auth: 'none',
    params: ProvincePageParams,
    query: AreaPageQuery,
    responses: {
      200: { description: 'The page (304 when If-None-Match matches)', schema: AreaPage },
      404: problem('Unknown province (`not_found`)'),
      ...publicProblems,
    },
  },
  getWardPage: {
    method: 'get',
    path: '/pages/areas/{province}/{ward}',
    operationId: 'getWardPage',
    summary: 'Football pitches in a ward or commune: counts, price range, venues, nearby wards',
    tags: ['pages'],
    auth: 'none',
    params: WardPageParams,
    query: AreaPageQuery,
    responses: {
      200: { description: 'The page (304 when If-None-Match matches)', schema: AreaPage },
      404: problem('Unknown ward, or no venue placed in it (`not_found`)'),
      ...publicProblems,
    },
  },
} satisfies Record<string, RouteDef>
