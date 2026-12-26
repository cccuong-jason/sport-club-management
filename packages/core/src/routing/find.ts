import {
  OSM_ATTRIBUTION,
  type RouteInput,
  type RouteProblemCode,
  type RouteView,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { withGameUser } from '../games/repository/tx'
import { rowsOf } from '../venue-truth/repository/tx'
import type { RoadPoint, Router } from './valhalla'

/*
 * The way to a pitch (ADR 0067). The caller's position is used for this one answer: it is in no
 * query, no log and no error. The destination is a game or venue the caller may see, looked up
 * here, so this is no open router.
 */

const STATUS = {
  router_unavailable: 'unavailable',
  no_route: 'not_found',
  destination_unplaced: 'not_found',
  not_found: 'not_found',
} as const satisfies Record<RouteProblemCode | 'not_found', string>

/** Why there is no way to show. The message is the code: positions stay out of error reports. */
export class RouteError extends Error {
  readonly code: (typeof STATUS)[keyof typeof STATUS]
  constructor(readonly problemCode: keyof typeof STATUS) {
    super(problemCode)
    this.name = 'RouteError'
    this.code = STATUS[problemCode]
  }
}

/** Anybody: games the public may see. Signed in: the caller's own games too. */
export type RouteCaller = { userId: string } | null

/** A link's budget per caller: a route costs the machine more than a read. */
export const ROUTE_LIMIT = { limit: 30, windowMs: 60_000 } as const

async function destination(
  db: Database,
  who: RouteCaller,
  to: RouteInput['to'],
): Promise<RoadPoint> {
  const shareToken = to.kind === 'game' ? to.shareToken : null
  const [row] = await withGameUser(db, { userId: who?.userId ?? '', shareToken }, async (tx) =>
    rowsOf<{ lat: number | null; lng: number | null }>(
      await tx.execute(
        to.kind === 'game'
          ? // A game at a directory venue goes to the venue's own position when it has none.
            sql`select coalesce(g.venue_lat, ST_Y(v.location::geometry)) as lat,
                coalesce(g.venue_lng, ST_X(v.location::geometry)) as lng
              from games g left join venues v on v.id = g.venue_id where g.id = ${to.id}::uuid`
          : sql`select ST_Y(c.location::geometry) as lat, ST_X(c.location::geometry) as lng
              from venues v join venues c on c.id = coalesce(v.merged_into_id, v.id)
              where v.id = ${to.id}::uuid and c.publishable`,
      ),
    ),
  )
  if (!row) throw new RouteError('not_found')
  if (row.lat === null || row.lng === null) throw new RouteError('destination_unplaced')
  return { lat: Number(row.lat), lng: Number(row.lng) }
}

export async function findRoute(
  db: Database,
  who: RouteCaller,
  input: RouteInput,
  router: Router | null,
): Promise<RouteView> {
  const to = await destination(db, who, input.to)
  const found = router ? await router.route(input.from, to) : 'unavailable'
  if (found === 'unavailable') throw new RouteError('router_unavailable')
  if (found === 'no_route') throw new RouteError('no_route')
  return { ...found, to, attribution: OSM_ATTRIBUTION }
}
