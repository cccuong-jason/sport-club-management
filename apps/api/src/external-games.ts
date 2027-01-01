import type { Hono } from 'hono'
import { ExternalGameList, externalGameRoutes } from '@scm/contract'
import { listExternalGames, type Database } from '@scm/core'
import type { Authenticator } from './auth'
import { defaultDiscoveryLimiters, type DiscoveryDeps } from './discovery'
import { HttpProblem } from './problem'
import { enforce, rateKey } from './rate-limit'
import { reply } from './respond'

/*
 * Open games listed on other sites (ADR 0074): public, read only. No cache keeps an answer, so
 * the switch takes them away at once.
 */

export type ExternalGameDeps = {
  db: Database | null
  auth: Authenticator
  now: () => Date
  limiters?: DiscoveryDeps['limiters']
}

export function mountExternalGameRoutes(app: Hono, deps: ExternalGameDeps) {
  const limiters = deps.limiters ?? defaultDiscoveryLimiters(deps.db)
  const route = externalGameRoutes.listExternalGames
  app.get(route.path, async (c) => {
    c.header('cache-control', 'no-store')
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    const header = c.req.header('authorization')
    const who = header ? await deps.auth.authenticate(header) : null
    enforce(
      c,
      await (who ? limiters.user : limiters.anonymous).take(
        rateKey(c, who?.userId ?? null),
        deps.now().getTime(),
      ),
    )
    const query = route.query.parse(c.req.query())
    return reply(c, ExternalGameList, await listExternalGames(deps.db, query, deps.now()))
  })
}
