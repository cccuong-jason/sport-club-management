import type { Context, Hono } from 'hono'
import { PlayedGameList, PlayedWards, playedWardsRoutes } from '@scm/contract'
import { getPlayedWards, listPlayedGames, type Database } from '@scm/core'
import type { Authenticator } from './auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Where the caller really played (ADR 0077). Wards say where a person lives: the caller's own
 * only, by their token, and no cache keeps it. There is no route that names somebody else.
 */

export type PlayedWardsDeps = { db: Database | null; auth: Authenticator }

export const PRIVATE_CACHE = 'private, no-store'

export function mountPlayedWardsRoutes(app: Hono, deps: PlayedWardsDeps) {
  async function own(c: Context) {
    c.header('cache-control', PRIVATE_CACHE)
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return { db: deps.db, user: { userId: who.userId } }
  }

  const r = playedWardsRoutes
  app.get(r.getMyWards.path, async (c) => {
    const { db, user } = await own(c)
    return reply(c, PlayedWards, await getPlayedWards(db, user))
  })
  app.get(r.listMyPlayedGames.path, async (c) => {
    const { db, user } = await own(c)
    const q = r.listMyPlayedGames.query.parse(c.req.query())
    return reply(c, PlayedGameList, await listPlayedGames(db, user, q))
  })
}
