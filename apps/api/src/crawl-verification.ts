import type { Context, Hono } from 'hono'
import {
  JudgeBudget,
  JudgeRunList,
  PriorProposalList,
  PriorProposalParams,
  PriorProposalView,
  SourceAccuracyList,
  VenueVerdicts,
  VenueVerdictsParams,
  VerdictDistribution,
  crawlVerificationRoutes as r,
} from '@scm/contract'
import {
  decidePriorProposal,
  getJudgeBudget,
  getVenueVerdicts,
  listJudgeRuns,
  listPriorProposals,
  listSourceAccuracy,
  liveVenueTruthConfig,
  verdictDistribution,
  type ConfigReader,
  type Database,
} from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Crawl-only verification (ADR 0045), operator token only: a venue's verdicts and the
 * judge's answers, the verdict distribution, the judge's run log and budget, accuracy per
 * source over time, and the prior changes waiting for an operator's decision.
 */

export type CrawlVerificationDeps = {
  db: Database | null
  internalAuth?: InternalAuth
  now?: () => Date
  /** The config store: a decision compares against the venue truth priors in force there. */
  config?: ConfigReader
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountCrawlVerificationRoutes(app: Hono, deps: CrawlVerificationDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')
  const now = deps.now ?? (() => new Date())

  app.get(honoPath(r.getVenueVerdicts.path), async (c) => {
    operator(c)
    const { id } = VenueVerdictsParams.parse(c.req.param())
    const view = await getVenueVerdicts(db(), id)
    c.header('cache-control', 'no-store')
    return reply(c, VenueVerdicts, view)
  })

  app.get(r.getVerdictDistribution.path, async (c) => {
    operator(c)
    const items = await verdictDistribution(db())
    c.header('cache-control', 'no-store')
    return reply(c, VerdictDistribution, { items })
  })

  app.get(r.listJudgeRuns.path, async (c) => {
    operator(c)
    const q = r.listJudgeRuns.query.parse(c.req.query())
    const page = await listJudgeRuns(db(), { before: q.cursor, limit: q.limit })
    c.header('cache-control', 'no-store')
    return reply(c, JudgeRunList, page)
  })

  app.get(r.getJudgeBudget.path, async (c) => {
    operator(c)
    const budget = await getJudgeBudget(db(), { now: now() })
    c.header('cache-control', 'no-store')
    return reply(c, JudgeBudget, budget)
  })

  app.get(r.listSourceAccuracy.path, async (c) => {
    operator(c)
    const q = r.listSourceAccuracy.query.parse(c.req.query())
    const items = await listSourceAccuracy(db(), q)
    c.header('cache-control', 'no-store')
    return reply(c, SourceAccuracyList, { items })
  })

  app.get(r.listPriorProposals.path, async (c) => {
    operator(c)
    const q = r.listPriorProposals.query.parse(c.req.query())
    const page = await listPriorProposals(db(), {
      status: q.status,
      before: q.cursor,
      limit: q.limit,
    })
    c.header('cache-control', 'no-store')
    return reply(c, PriorProposalList, page)
  })

  for (const [route, decision] of [
    [r.approvePriorProposal, 'approved'],
    [r.rejectPriorProposal, 'rejected'],
  ] as const) {
    app.post(honoPath(route.path), async (c) => {
      const actor = operator(c)
      const { id } = PriorProposalParams.parse(c.req.param())
      const raw = await c.req.json().catch(() => ({}))
      const body = route.body.parse(raw ?? {})
      const view = await decidePriorProposal(
        db(),
        actor,
        { proposalId: id, decision, note: body.note ?? null },
        { now: now(), base: deps.config ? await liveVenueTruthConfig(deps.config) : undefined },
      )
      return reply(c, PriorProposalView, view)
    })
  }
}
