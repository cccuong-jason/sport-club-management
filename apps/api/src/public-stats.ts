import type { Hono } from 'hono'
import { PublicStats, publicStatsRoutes } from '@scm/contract'
import { getPublicStats, type Database } from '@scm/core'
import { sendCached } from './cache'
import { defaultDiscoveryLimiters, type DiscoveryDeps } from './discovery'
import { HttpProblem } from './problem'
import { enforce, rateKey } from './rate-limit'

/*
 * Three counts of the whole product (ADR 0085). The same for everybody, so this process counts at most once in
 * ten minutes, however many ask; a count that failed is not kept.
 */

export type PublicStatsDeps = {
  db: Database | null
  now: () => Date
  limiters?: DiscoveryDeps['limiters']
}

export const STATS_TTL_MS = 600_000
export const STATS_CACHE = 'public, max-age=600, s-maxage=600, stale-while-revalidate=3600'

export function mountPublicStatsRoutes(app: Hono, deps: PublicStatsDeps) {
  const { anonymous } = deps.limiters ?? defaultDiscoveryLimiters(deps.db)
  let kept: { at: number; stats: Promise<PublicStats> } | null = null

  app.get(publicStatsRoutes.getPublicStats.path, async (c) => {
    const now = deps.now()
    enforce(c, await anonymous.take(rateKey(c, null), now.getTime()))
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    if (!kept || now.getTime() - kept.at >= STATS_TTL_MS) {
      const mine = { at: now.getTime(), stats: getPublicStats(deps.db, now) }
      kept = mine
      mine.stats.catch(() => {
        if (kept === mine) kept = null
      })
    }
    return sendCached(c, PublicStats, await kept.stats, STATS_CACHE)
  })
}
