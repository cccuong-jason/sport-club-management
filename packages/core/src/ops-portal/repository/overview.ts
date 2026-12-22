import type { CoverageReport } from '@scm/contract'
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { crawlCells, crawlFrontier } from '../../db/crawl-registry-schema'
import { crawlRuns } from '../../db/crawler-schema'
import { crawlRunRequests } from '../../db/ops-portal-schema'
import { getCoverageReport } from '../../crawl-coverage'
import { listSocialSources } from '../../social'
import { blockedSources, type BlockedSource } from '../domain/blocked'
import { toOpsRun, type OpsRun } from './runs'
import { withOpsPortal } from './tx'

/*
 * The overview screen (ADR 0044): runs of the last 24 hours, recent failures, blocked sources
 * (last 7 days, plus halted social platforms), the crawl's queue depth and coverage per
 * province (read from the coverage projection, ADR 0036).
 */

const HOUR_MS = 3_600_000

export type QueueDepth = {
  /** Frontier URLs whose due time has come (queued, done or failed) and claims whose lease ended. */
  frontierDue: number
  frontierClaimed: number
  /** Units due now (pending, done or failed past their due time). */
  cellsDue: number
  cellsRunning: number
  /** Jobs enqueued for running runs and not finished. */
  jobsPending: number
  runRequestsPending: number
}

export type ProvinceCoverage = {
  provinceId: string
  venues: number
  withPrice: number
  withPhone: number
  withLocation: number
  verified: number
}

export type OpsOverview = {
  asOf: string
  runs24h: Record<'running' | 'succeeded' | 'failed' | 'stopped', number>
  recentRuns: OpsRun[]
  recentFailures: OpsRun[]
  blocked: (
    | BlockedSource
    | { sourceId: string; kind: 'checkpoint'; code: string; count: number; lastSeenAt: string }
  )[]
  queue: QueueDepth
  coverage: {
    asOf: string | null
    totals: { venues: number }
    provinces: ProvinceCoverage[]
    /** Per sport: the country ('*') first, then every province, zeros included (ADR 0058). */
    sports: NonNullable<CoverageReport['sports']>
  }
}

const count = (v: unknown) => Number(v ?? 0)

export async function getOpsOverview(db: Database, now: Date = new Date()): Promise<OpsOverview> {
  const since24h = new Date(now.getTime() - 24 * HOUR_MS)
  const since7d = new Date(now.getTime() - 7 * 24 * HOUR_MS)
  const at = now.toISOString()
  const crawl = await withOpsPortal(db, async (tx) => {
    const byStatus = await tx
      .select({ status: crawlRuns.status, n: sql<number>`count(*)::int` })
      .from(crawlRuns)
      .where(gte(crawlRuns.startedAt, since24h))
      .groupBy(crawlRuns.status)
    const recent = await tx.select().from(crawlRuns).orderBy(desc(crawlRuns.startedAt)).limit(10)
    const failures = await tx
      .select()
      .from(crawlRuns)
      .where(and(eq(crawlRuns.status, 'failed'), gte(crawlRuns.startedAt, since7d)))
      .orderBy(desc(crawlRuns.startedAt))
      .limit(10)
    const week = await tx
      .select({
        sourceId: crawlRuns.sourceId,
        status: crawlRuns.status,
        stopReason: crawlRuns.stopReason,
        lastErrorCode: crawlRuns.lastErrorCode,
        reasons: crawlRuns.reasons,
        startedAt: crawlRuns.startedAt,
      })
      .from(crawlRuns)
      .where(gte(crawlRuns.startedAt, since7d))
      .orderBy(desc(crawlRuns.startedAt))
      .limit(2000)
    // Raw SQL: instants as ISO text with a cast (postgres.js refuses Date parameters).
    const [frontier] = await tx
      .select({
        due: sql<number>`count(*) filter (where ${crawlFrontier.status} <> 'claimed' and ${crawlFrontier.dueAt} <= ${at}::timestamptz)::int`,
        claimed: sql<number>`count(*) filter (where ${crawlFrontier.status} = 'claimed')::int`,
      })
      .from(crawlFrontier)
    const [cells] = await tx
      .select({
        due: sql<number>`count(*) filter (where ${crawlCells.status} <> 'running' and (${crawlCells.dueAt} is null or ${crawlCells.dueAt} <= ${at}::timestamptz))::int`,
        running: sql<number>`count(*) filter (where ${crawlCells.status} = 'running')::int`,
      })
      .from(crawlCells)
    const [jobs] = await tx
      .select({ n: sql<number>`coalesce(sum(${crawlRuns.jobsPending}), 0)::int` })
      .from(crawlRuns)
      .where(eq(crawlRuns.status, 'running'))
    const [requests] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(crawlRunRequests)
      .where(eq(crawlRunRequests.status, 'pending'))
    return { byStatus, recent, failures, week, frontier, cells, jobs, requests }
  })

  const social = await listSocialSources(db, { now })
  const halted = social
    .filter((s) => s.status === 'halted')
    .map((s) => ({
      sourceId: s.platform,
      kind: 'checkpoint' as const,
      code: s.reason ?? 'social_source_halted',
      count: 1,
      lastSeenAt: new Date(s.since).toISOString(),
    }))

  const report = await getCoverageReport(db, { provinceId: null })
  const runs24h = { running: 0, succeeded: 0, failed: 0, stopped: 0 }
  for (const r of crawl.byStatus) {
    if (r.status in runs24h) runs24h[r.status as keyof typeof runs24h] = count(r.n)
  }
  return {
    asOf: at,
    runs24h,
    recentRuns: crawl.recent.map(toOpsRun),
    recentFailures: crawl.failures.map(toOpsRun),
    blocked: [
      ...blockedSources(
        crawl.week.map((r) => ({ ...r, reasons: r.reasons, startedAt: r.startedAt.toISOString() })),
      ),
      ...halted,
    ],
    queue: {
      frontierDue: count(crawl.frontier?.due),
      frontierClaimed: count(crawl.frontier?.claimed),
      cellsDue: count(crawl.cells?.due),
      cellsRunning: count(crawl.cells?.running),
      jobsPending: count(crawl.jobs?.n),
      runRequestsPending: count(crawl.requests?.n),
    },
    coverage: {
      asOf: report.asOf ? new Date(report.asOf).toISOString() : null,
      totals: { venues: report.totals.venues },
      sports: report.sports ?? [],
      provinces: report.provinces
        .map((p) => ({
          provinceId: p.provinceId,
          venues: p.venues,
          withPrice: p.withPrice,
          withPhone: p.withPhone,
          withLocation: p.withLocation,
          verified: p.verified,
        }))
        .sort((a, b) => b.venues - a.venues || a.provinceId.localeCompare(b.provinceId)),
    },
  }
}
