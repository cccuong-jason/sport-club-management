import type { Context, Hono } from 'hono'
import {
  AreaList,
  AreaOutline,
  MeetingView,
  RouteView,
  areaRoutes,
  meetingPointRoutes,
} from '@scm/contract'
import {
  findMeetingPoint,
  findRoute,
  getAreaOutline,
  listAreas,
  MEETING_LIMIT,
  ROUTE_LIMIT,
  type Database,
  type Router,
  type TravelTimes,
} from '@scm/core'
import type { Authenticator } from './auth'
import { sendCached } from './cache'
import { defaultDiscoveryLimiters, type DiscoveryDeps } from './discovery'
import { HttpProblem } from './problem'
import { enforce, fixedWindowLimiter, rateKey, sharedLimiter, type RateLimiter } from './rate-limit'
import { reply } from './respond'

/*
 * Areas and the way to a pitch (ADR 0067), and a fair meeting point (ADR 0077). Areas are public and
 * change with the extract, about once a month. A route or a meeting point answers one caller: no
 * cache keeps it, and no log or error names a position or an area.
 */

export type AreaDeps = {
  db: Database | null
  auth: Authenticator
  now: () => Date
  limiters?: DiscoveryDeps['limiters']
  routeLimiter?: RateLimiter
  meetingLimiter?: RateLimiter
  router?: (Router & Partial<TravelTimes>) | null
}

/** Asked with the version it has: that content never changes. */
export const VERSIONED_CACHE = 'public, max-age=31536000, immutable'
export const AREA_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400'

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountAreaRoutes(app: Hono, deps: AreaDeps) {
  const limiters = deps.limiters ?? defaultDiscoveryLimiters(deps.db)
  const routeLimiter =
    deps.routeLimiter ??
    (deps.db
      ? sharedLimiter(deps.db, { scope: 'map:route', ...ROUTE_LIMIT })
      : fixedWindowLimiter(ROUTE_LIMIT))
  const meetingLimiter =
    deps.meetingLimiter ??
    (deps.db
      ? sharedLimiter(deps.db, { scope: 'map:meeting', ...MEETING_LIMIT })
      : fixedWindowLimiter(MEETING_LIMIT))
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  /** The caller, when there is a valid token; everybody has a budget. */
  async function limited(c: Context, budget?: RateLimiter) {
    const header = c.req.header('authorization')
    const who = header ? await deps.auth.authenticate(header) : null
    const limiter = budget ?? (who ? limiters.user : limiters.anonymous)
    enforce(c, await limiter.take(rateKey(c, who?.userId ?? null), deps.now().getTime()))
    return who
  }

  const body = (c: Context): Promise<unknown> =>
    c.req.json().catch(() => {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    })

  const r = areaRoutes
  app.get(honoPath(r.listAreas.path), async (c) => {
    await limited(c)
    const q = r.listAreas.query.parse(c.req.query())
    return sendCached(c, AreaList, await listAreas(db(), q), AREA_CACHE)
  })
  app.get(honoPath(r.getAreaOutline.path), async (c) => {
    await limited(c)
    const { code } = r.getAreaOutline.params.parse(c.req.param())
    const { v } = r.getAreaOutline.query.parse(c.req.query())
    const area = await getAreaOutline(db(), code)
    return sendCached(c, AreaOutline, area, v === area.version ? VERSIONED_CACHE : AREA_CACHE)
  })
  app.post(honoPath(r.findRoute.path), async (c) => {
    c.header('cache-control', 'no-store')
    const who = await limited(c, routeLimiter)
    const input = r.findRoute.body.parse(await body(c))
    return reply(c, RouteView, await findRoute(db(), who, input, deps.router ?? null))
  })
  const m = meetingPointRoutes.findMeetingPoint
  app.post(m.path, async (c) => {
    c.header('cache-control', 'no-store')
    await limited(c, meetingLimiter)
    const input = m.body.parse(await body(c))
    const { router } = deps
    return reply(
      c,
      MeetingView,
      await findMeetingPoint(
        db(),
        input,
        router?.times ? { times: router.times } : null,
        deps.now(),
      ),
    )
  })
}
