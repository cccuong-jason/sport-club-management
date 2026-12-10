import { and, asc, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { crawlSources } from '../../db/crawl-registry-schema'
import { crawlRuns, crawlSnapshots } from '../../db/crawler-schema'
import { crawlAreas, crawlRunRequests } from '../../db/ops-portal-schema'
import { actorName, hasRole, type OpsActor } from '../domain/actor'
import { clampLimit, decodeCursor, encodeCursor } from '../domain/cursor'
import { OpsPortalError } from '../domain/errors'
import { audit, withOpsPortal } from './tx'

/*
 * Runs in the ops portal (ADR 0044): the run log with per-step counts, cancel, and run
 * requests (the worker's `crawl_run_requests` job starts them). Reads and writes as
 * scm_ops_portal; every write is audited in its transaction.
 */

export const RUN_STATUSES = ['running', 'succeeded', 'failed', 'stopped'] as const
export type OpsRunStatus = (typeof RUN_STATUSES)[number]

export const RUN_STEP_COUNTERS = [
  'discovered',
  'pagesFetched',
  'snapshots',
  'extracted',
  'candidates',
  'emitted',
  'skipped',
  'errors',
  'llmCalls',
  'llmInputTokens',
  'llmOutputTokens',
] as const

export type OpsRun = {
  id: string
  areaId: string
  sourceId: string | null
  source: string
  trigger: string
  dryRun: boolean
  status: OpsRunStatus
  stopReason: string | null
  startedAt: string
  finishedAt: string | null
  deadlineAt: string
  jobsPending: number
  counts: Record<(typeof RUN_STEP_COUNTERS)[number], number>
  maxPages: number
  maxLlmTokens: number
  outcomes: Record<string, number>
  reasons: Record<string, number>
  lastErrorCode: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function toOpsRun(r: typeof crawlRuns.$inferSelect): OpsRun {
  return {
    id: r.id,
    areaId: r.areaId,
    sourceId: r.sourceId,
    source: r.source,
    trigger: r.trigger,
    dryRun: r.dryRun,
    status: r.status as OpsRunStatus,
    stopReason: r.stopReason,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    deadlineAt: r.deadlineAt.toISOString(),
    jobsPending: r.jobsPending,
    counts: Object.fromEntries(RUN_STEP_COUNTERS.map((k) => [k, r[k]])) as OpsRun['counts'],
    maxPages: r.maxPages,
    maxLlmTokens: r.maxLlmTokens,
    outcomes: r.outcomes,
    reasons: r.reasons,
    lastErrorCode: r.lastErrorCode,
  }
}

export type RunListQuery = {
  cursor?: string
  limit?: number
  areaId?: string
  sourceId?: string
  status?: OpsRunStatus
}

/** The run log, newest first, keyset-paginated on (started_at, id). */
export async function listOpsRuns(
  db: Database,
  q: RunListQuery = {},
): Promise<{ items: OpsRun[]; nextCursor: string | null }> {
  const limit = clampLimit(q.limit)
  const key = decodeCursor(q.cursor, 2)
  if (q.cursor && !key) return { items: [], nextCursor: null }
  const rows = await withOpsPortal(db, (tx) => {
    const after = key
      ? or(
          lt(crawlRuns.startedAt, new Date(String(key[0]))),
          and(eq(crawlRuns.startedAt, new Date(String(key[0]))), lt(crawlRuns.id, String(key[1]))),
        )
      : undefined
    return tx
      .select()
      .from(crawlRuns)
      .where(
        and(
          after,
          q.areaId ? eq(crawlRuns.areaId, q.areaId) : undefined,
          q.sourceId ? eq(crawlRuns.sourceId, q.sourceId) : undefined,
          q.status ? eq(crawlRuns.status, q.status) : undefined,
        ),
      )
      .orderBy(desc(crawlRuns.startedAt), desc(crawlRuns.id))
      .limit(limit + 1)
  })
  const page = rows.slice(0, limit).map(toOpsRun)
  const last = page[page.length - 1]
  return {
    items: page,
    nextCursor: rows.length > limit && last ? encodeCursor([last.startedAt, last.id]) : null,
  }
}

export type OpsSnapshotMeta = {
  key: string
  source: string
  sourceRef: string
  url: string | null
  kind: string
  contentType: string
  byteSize: number
  httpStatus: number | null
  fetchedAt: string
}

export type OpsRunDetail = OpsRun & {
  /** The run request that started it, when it came from the portal. */
  requestId: string | null
  snapshots: OpsSnapshotMeta[]
  snapshotsNextCursor: string | null
}

const snapshotMeta = (s: typeof crawlSnapshots.$inferSelect): OpsSnapshotMeta => ({
  key: s.key,
  source: s.source,
  sourceRef: s.sourceRef,
  url: s.url,
  kind: s.kind,
  contentType: s.contentType,
  byteSize: s.byteSize,
  httpStatus: s.httpStatus,
  fetchedAt: s.fetchedAt.toISOString(),
})

/** One run with its documents (paginated by key). */
export async function getOpsRun(
  db: Database,
  runId: string,
  q: { snapshotsCursor?: string; snapshotsLimit?: number } = {},
): Promise<OpsRunDetail> {
  if (!UUID.test(runId)) throw new OpsPortalError('run_not_found')
  const limit = clampLimit(q.snapshotsLimit, 50)
  return withOpsPortal(db, async (tx) => {
    const [run] = await tx.select().from(crawlRuns).where(eq(crawlRuns.id, runId))
    if (!run) throw new OpsPortalError('run_not_found')
    const snaps = await tx
      .select()
      .from(crawlSnapshots)
      .where(
        and(
          eq(crawlSnapshots.runId, runId),
          q.snapshotsCursor ? gt(crawlSnapshots.key, q.snapshotsCursor) : undefined,
        ),
      )
      .orderBy(asc(crawlSnapshots.key))
      .limit(limit + 1)
    const [request] = await tx
      .select({ id: crawlRunRequests.id })
      .from(crawlRunRequests)
      .where(
        sql`${crawlRunRequests.results} @> ${JSON.stringify({ [run.sourceId ?? run.source]: { runId } })}::jsonb`,
      )
      .limit(1)
    const page = snaps.slice(0, limit)
    return {
      ...toOpsRun(run),
      requestId: request?.id ?? null,
      snapshots: page.map(snapshotMeta),
      snapshotsNextCursor: snaps.length > limit ? page[page.length - 1]!.key : null,
    }
  })
}

/**
 * Ends a running run as `stopped` with reason `cancelled`. Jobs of the run already queued skip
 * themselves (the pipeline checks the status first). 409 run_not_running when it had ended.
 */
export async function cancelOpsRun(db: Database, actor: OpsActor, runId: string): Promise<OpsRun> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  if (!UUID.test(runId)) throw new OpsPortalError('run_not_found')
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx.select().from(crawlRuns).where(eq(crawlRuns.id, runId)).for('update')
    if (!before) throw new OpsPortalError('run_not_found')
    if (before.status !== 'running') throw new OpsPortalError('run_not_running')
    const [after] = await tx
      .update(crawlRuns)
      .set({ status: 'stopped', stopReason: 'cancelled', finishedAt: sql`now()` })
      .where(and(eq(crawlRuns.id, runId), eq(crawlRuns.status, 'running')))
      .returning()
    await audit(tx, actor, {
      action: 'crawl_run_cancelled',
      targetType: 'crawl_run',
      targetId: runId,
      before: { status: before.status },
      after: { status: 'stopped', stopReason: 'cancelled' },
    })
    return toOpsRun(after!)
  })
}

// ---------------------------------------------------------------------------------------
// Run requests

export type RunRequestStatus = 'pending' | 'started' | 'failed' | 'cancelled'

export type RunRequestResult = { runId: string } | { error: string }

export type OpsRunRequest = {
  id: string
  areaId: string
  sourceIds: string[]
  dryRun: boolean
  force: boolean
  maxPages: number | null
  status: RunRequestStatus
  results: Record<string, RunRequestResult>
  requestedBy: string
  requestedAt: string
  claimedAt: string | null
  finishedAt: string | null
}

export function toRunRequest(r: typeof crawlRunRequests.$inferSelect): OpsRunRequest {
  const results: Record<string, RunRequestResult> = {}
  for (const [k, v] of Object.entries(r.results)) {
    if (v && typeof v === 'object' && 'runId' in v && typeof v.runId === 'string') {
      results[k] = { runId: v.runId }
    } else if (v && typeof v === 'object' && 'error' in v && typeof v.error === 'string') {
      results[k] = { error: v.error }
    }
  }
  return {
    id: r.id,
    areaId: r.areaId,
    sourceIds: r.sourceIds,
    dryRun: r.dryRun,
    force: r.force,
    maxPages: r.maxPages,
    status: r.status as RunRequestStatus,
    results,
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt.toISOString(),
    claimedAt: r.claimedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
  }
}

export type RunRequestInput = {
  areaId: string
  sourceIds: string[]
  dryRun: boolean
  force?: boolean
  maxPages?: number | null
}

/** Records a request for the worker. Unknown area or source ids are refused here, not later. */
export async function requestOpsRun(
  db: Database,
  actor: OpsActor,
  input: RunRequestInput,
): Promise<OpsRunRequest> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  const sourceIds = [...new Set(input.sourceIds)]
  return withOpsPortal(db, async (tx) => {
    const [area] = await tx
      .select({ id: crawlAreas.id })
      .from(crawlAreas)
      .where(eq(crawlAreas.id, input.areaId))
    if (!area) throw new OpsPortalError('unknown_area')
    const known = await tx
      .select({ id: crawlSources.id })
      .from(crawlSources)
      .where(inArray(crawlSources.id, sourceIds))
    if (known.length !== sourceIds.length || sourceIds.length === 0) {
      throw new OpsPortalError('unknown_source')
    }
    const [row] = await tx
      .insert(crawlRunRequests)
      .values({
        areaId: input.areaId,
        sourceIds,
        dryRun: input.dryRun,
        force: input.force ?? false,
        maxPages: input.maxPages ?? null,
        requestedBy: actorName(actor),
      })
      .returning()
    const view = toRunRequest(row!)
    await audit(tx, actor, {
      action: 'crawl_run_requested',
      targetType: 'crawl_run_request',
      targetId: view.id,
      before: null,
      after: {
        areaId: view.areaId,
        sourceIds: view.sourceIds,
        dryRun: view.dryRun,
        force: view.force,
        maxPages: view.maxPages,
      },
    })
    return view
  })
}

export async function listOpsRunRequests(
  db: Database,
  q: { cursor?: string; limit?: number; status?: RunRequestStatus } = {},
): Promise<{ items: OpsRunRequest[]; nextCursor: string | null }> {
  if (q.cursor !== undefined && !UUID.test(q.cursor)) return { items: [], nextCursor: null }
  const limit = clampLimit(q.limit, 20)
  const rows = await withOpsPortal(db, (tx) =>
    tx
      .select()
      .from(crawlRunRequests)
      .where(
        and(
          q.cursor ? lt(crawlRunRequests.id, q.cursor) : undefined,
          q.status ? eq(crawlRunRequests.status, q.status) : undefined,
        ),
      )
      .orderBy(desc(crawlRunRequests.id))
      .limit(limit + 1),
  )
  const page = rows.slice(0, limit).map(toRunRequest)
  return { items: page, nextCursor: rows.length > limit ? page[page.length - 1]!.id : null }
}

/** Cancels a request no worker has claimed yet. 409 run_request_not_pending otherwise. */
export async function cancelOpsRunRequest(
  db: Database,
  actor: OpsActor,
  requestId: string,
): Promise<OpsRunRequest> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  if (!UUID.test(requestId)) throw new OpsPortalError('run_request_not_found')
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx
      .select()
      .from(crawlRunRequests)
      .where(eq(crawlRunRequests.id, requestId))
      .for('update')
    if (!before) throw new OpsPortalError('run_request_not_found')
    // A claimed request is being started right now: the runs it starts can be cancelled instead.
    if (before.status !== 'pending' || before.claimedAt !== null) {
      throw new OpsPortalError('run_request_not_pending')
    }
    const [after] = await tx
      .update(crawlRunRequests)
      .set({ status: 'cancelled', finishedAt: sql`now()` })
      .where(eq(crawlRunRequests.id, requestId))
      .returning()
    await audit(tx, actor, {
      action: 'crawl_run_request_cancelled',
      targetType: 'crawl_run_request',
      targetId: requestId,
      before: { status: 'pending' },
      after: { status: 'cancelled' },
    })
    return toRunRequest(after!)
  })
}
