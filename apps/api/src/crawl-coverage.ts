import type { Context, Hono } from 'hono'
import {
  CoverageReport,
  CrawlChangeList,
  SocialTargetList,
  SocialTargetParams,
  SocialTargetView,
  crawlCoverageRoutes as r,
} from '@scm/contract'
import {
  getCoverageReport,
  listCrawlChanges,
  listSocialTargetsForOperator,
  setSocialTargetEnabled,
  type Database,
  type SocialTargetRow,
} from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Operator views of the crawler (ADR 0036), operator token only: coverage per province and
 * source (read from the projection the crawl_coverage_refresh job builds), change events
 * found on re-crawls, and the social targets in the source registry with their switch.
 */

export type CrawlCoverageDeps = {
  db: Database | null
  internalAuth?: InternalAuth
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

const targetView = ({ createdAt: _c, sourceId: _s, ...t }: SocialTargetRow) => t

export function mountCrawlCoverageRoutes(app: Hono, deps: CrawlCoverageDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')

  app.get(r.getCrawlCoverage.path, async (c) => {
    operator(c)
    const q = r.getCrawlCoverage.query.parse(c.req.query())
    const report = await getCoverageReport(db(), { provinceId: q.province ?? null })
    c.header('cache-control', 'no-store')
    return reply(c, CoverageReport, report)
  })

  app.get(r.listCrawlChanges.path, async (c) => {
    operator(c)
    const q = r.listCrawlChanges.query.parse(c.req.query())
    const page = await listCrawlChanges(db(), {
      sourceId: q.source,
      kind: q.kind,
      before: q.cursor,
      limit: q.limit,
    })
    c.header('cache-control', 'no-store')
    return reply(c, CrawlChangeList, page)
  })

  app.get(r.listSocialTargets.path, async (c) => {
    operator(c)
    const items = (await listSocialTargetsForOperator(db())).map(targetView)
    c.header('cache-control', 'no-store')
    return reply(c, SocialTargetList, { items })
  })

  for (const [route, enabled] of [
    [r.enableSocialTarget, true],
    [r.disableSocialTarget, false],
  ] as const) {
    app.post(honoPath(route.path), async (c) => {
      operator(c)
      const { id } = SocialTargetParams.parse(c.req.param())
      const row = await setSocialTargetEnabled(db(), id, enabled)
      if (!row) throw new HttpProblem('not_found')
      return reply(c, SocialTargetView, targetView(row))
    })
  }
}
