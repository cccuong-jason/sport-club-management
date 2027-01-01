import { Problem } from './common'
import { ExternalGameList, ExternalGameQuery } from './external-games'
import type { RouteDef } from './routes'

const problem = (description: string) => ({ description, schema: Problem })

/** Open games listed on other sites (ADR 0074). Read only: there is no way to join one here. */
export const externalGameRoutes = {
  listExternalGames: {
    method: 'get',
    path: '/v1/external-games',
    operationId: 'listExternalGames',
    summary:
      'Open games listed on other sites, soonest first. Facts and a link to the source; not games of ours',
    tags: ['external-games'],
    auth: 'none',
    query: ExternalGameQuery,
    responses: {
      200: {
        description: 'One page; empty while reading other sites is switched off',
        schema: ExternalGameList,
      },
      400: problem('`validation_failed`, `invalid_cursor` or `invalid_time_window`'),
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
