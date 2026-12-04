import type { Context, Hono } from 'hono'
import { JobsHealthResponse, JobStatusList, JobStatusQuery, opsRoutes } from '@scm/contract'
import { listJobStatus, summarizeHealth, type Database } from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Job status (ADR 0031). The worker writes each job's definition and outcome to
 * scheduled_jobs and job_runs; the API only reads them (role scm_ops_reader), so it
 * reports health without knowing the worker's environment.
 *
 * GET /health/jobs is for uptime monitors: counts only, 503 when an enabled job is late
 * or failing, or when no job is registered at all (the worker never started).
 * GET /internal/jobs is the operator's view, with leases and recent runs.
 */

export type OpsDeps = {
  db: Database | null
  internalAuth?: InternalAuth
  now: () => Date
}

/** Dates to ISO strings, as the contract's instants expect. */
const wire = <T>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T

export function mountOpsRoutes(app: Hono, deps: OpsDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const auth: InternalAuth = deps.internalAuth ?? (() => null)

  app.get(opsRoutes.jobsHealth.path, async (c: Context) => {
    const now = deps.now()
    const jobs = await listJobStatus(db(), { now, runs: 0 })
    const summary = summarizeHealth(jobs.map((j) => j.health))
    const status = jobs.length === 0 ? 'degraded' : summary.status
    c.header('cache-control', 'no-store')
    return reply(
      c,
      JobsHealthResponse,
      { status, counts: summary.counts, asOf: now.toISOString() },
      status === 'ok' ? 200 : 503,
    )
  })

  app.get(opsRoutes.listJobs.path, async (c: Context) => {
    authorize(c, auth, 'operator')
    const query = JobStatusQuery.parse(c.req.query())
    const now = deps.now()
    const items = await listJobStatus(db(), { now, runs: query.runs })
    c.header('cache-control', 'no-store')
    return reply(c, JobStatusList, wire({ items, asOf: now }))
  })
}
