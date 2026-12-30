import { and, desc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { crawlHostSlots, crawlJobKeys, crawlRuns, crawlSnapshots } from '../db/crawler-schema'
import { withCrawler } from './role'

/*
 * Crawler bookkeeping for apps/worker: run log, snapshot index, idempotency keys
 * and per-host rate-limit slots. Global data (no club, no personal data); every
 * query runs as scm_crawler, which can see these tables and nothing else.
 * Exported at `@scm/core/crawler`, not from the main entry: web and api have no
 * use for it and their role (scm_app) has no access.
 */

export { CRAWLER_TABLES } from '../db/crawler-schema'
export { CRAWL_REGISTRY_TABLES } from '../db/crawl-registry-schema'
export { withCrawler } from './role'
export * from './registry'
export * from './items'
export * from './run-requests'
export * from './politeness'
export * from './api-usage'

export const CRAWL_SOURCES = [
  'google_places',
  'osm',
  'web_page',
  'facebook_page',
  'tiktok',
  'directory_site',
  'overture',
] as const
export type CrawlSource = (typeof CRAWL_SOURCES)[number]
export type CrawlTrigger = 'cli' | 'schedule' | 'api'
export type CrawlRunStatus = 'running' | 'succeeded' | 'failed' | 'stopped'

export const RUN_COUNTERS = [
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
export type RunCounter = (typeof RUN_COUNTERS)[number]
export type RunCounters = Record<RunCounter, number>

export type CrawlRun = RunCounters & {
  id: string
  areaId: string
  source: CrawlSource
  /** Registry id (crawl_sources); null for runs recorded before the registry. */
  sourceId: string | null
  trigger: CrawlTrigger
  dryRun: boolean
  status: CrawlRunStatus
  stopReason: string | null
  startedAt: string
  finishedAt: string | null
  deadlineAt: string
  jobsPending: number
  maxPages: number
  maxLlmTokens: number
  outcomes: Record<string, number>
  reasons: Record<string, number>
  lastErrorCode: string | null
}

export type SnapshotMeta = {
  key: string
  runId: string | null
  source: CrawlSource
  sourceRef: string
  url: string | null
  kind: string
  contentType: string
  byteSize: number
  sha256: string
  httpStatus: number | null
  fetchedAt: string
  publishedAt: string | null
  related: string[]
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

function toRun(r: typeof crawlRuns.$inferSelect): CrawlRun {
  return {
    id: r.id,
    areaId: r.areaId,
    source: r.source as CrawlSource,
    sourceId: r.sourceId,
    trigger: r.trigger as CrawlTrigger,
    dryRun: r.dryRun,
    status: r.status as CrawlRunStatus,
    stopReason: r.stopReason,
    startedAt: r.startedAt.toISOString(),
    finishedAt: iso(r.finishedAt),
    deadlineAt: r.deadlineAt.toISOString(),
    jobsPending: r.jobsPending,
    discovered: r.discovered,
    pagesFetched: r.pagesFetched,
    snapshots: r.snapshots,
    extracted: r.extracted,
    candidates: r.candidates,
    emitted: r.emitted,
    skipped: r.skipped,
    errors: r.errors,
    llmCalls: r.llmCalls,
    llmInputTokens: r.llmInputTokens,
    llmOutputTokens: r.llmOutputTokens,
    maxPages: r.maxPages,
    maxLlmTokens: r.maxLlmTokens,
    outcomes: r.outcomes,
    reasons: r.reasons,
    lastErrorCode: r.lastErrorCode,
  }
}

const CODE = /^[a-z][a-z0-9_]{0,63}$/

/** Outcome and reason names become JSON keys; keep them to short snake_case codes. */
function assertCode(code: string) {
  if (!CODE.test(code)) throw new Error(`Invalid crawler code: ${code}`)
  return code
}

export async function createCrawlRun(
  db: Database,
  input: {
    areaId: string
    source: CrawlSource
    sourceId?: string | null
    trigger: CrawlTrigger
    dryRun: boolean
    maxPages: number
    maxLlmTokens: number
    deadlineAt: Date
  },
): Promise<CrawlRun> {
  if (!CRAWL_SOURCES.includes(input.source)) throw new Error('Unknown crawl source')
  const [row] = await withCrawler(db, (tx) => tx.insert(crawlRuns).values(input).returning())
  return toRun(row!)
}

export async function getCrawlRun(db: Database, runId: string): Promise<CrawlRun | null> {
  const [row] = await withCrawler(db, (tx) =>
    tx.select().from(crawlRuns).where(eq(crawlRuns.id, runId)),
  )
  return row ? toRun(row) : null
}

export async function listCrawlRuns(
  db: Database,
  filter: { areaId?: string; source?: CrawlSource; limit?: number } = {},
): Promise<CrawlRun[]> {
  const where = and(
    filter.areaId ? eq(crawlRuns.areaId, filter.areaId) : undefined,
    filter.source ? eq(crawlRuns.source, filter.source) : undefined,
  )
  const rows = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(crawlRuns)
      .where(where)
      .orderBy(desc(crawlRuns.startedAt))
      .limit(Math.min(Math.max(filter.limit ?? 20, 1), 200)),
  )
  return rows.map(toRun)
}

/** Atomically adds counts to a jsonb object of counters (keys are validated codes). */
function addCounts(
  column: typeof crawlRuns.outcomes | typeof crawlRuns.reasons,
  counts: Record<string, number>,
) {
  const entries = Object.entries(counts).filter(([, n]) => Number.isSafeInteger(n) && n !== 0)
  const parts = entries.map(
    ([k, n]) => sql`${assertCode(k)}::text, coalesce((${column}->>${k})::int, 0) + ${n}`,
  )
  return sql`${column} || jsonb_build_object(${sql.join(parts, sql`, `)})`
}

/**
 * Adds to a run's counters and to its outcome and reason counts, in one atomic
 * UPDATE. jobsPending never goes below 0 (a job retried after its effect was
 * recorded may report twice; the deadline still ends such a run).
 */
export async function bumpCrawlRun(
  db: Database,
  runId: string,
  delta: Partial<RunCounters> & {
    jobsPending?: number
    outcomes?: Record<string, number>
    reasons?: Record<string, number>
  },
): Promise<void> {
  const set: Record<string, unknown> = {}
  for (const k of RUN_COUNTERS) {
    const n = delta[k]
    if (n) set[k] = sql`${crawlRuns[k]} + ${n}`
  }
  if (delta.jobsPending) {
    set.jobsPending = sql`greatest(${crawlRuns.jobsPending} + ${delta.jobsPending}, 0)`
  }
  const outcomes = Object.keys(delta.outcomes ?? {}).length ? delta.outcomes! : null
  const reasons = Object.keys(delta.reasons ?? {}).length ? delta.reasons! : null
  if (outcomes) set.outcomes = addCounts(crawlRuns.outcomes, outcomes)
  if (reasons) {
    set.reasons = addCounts(crawlRuns.reasons, reasons)
    set.lastErrorCode = assertCode(Object.keys(reasons).at(-1)!)
  }
  if (Object.keys(set).length === 0) return
  await withCrawler(db, (tx) => tx.update(crawlRuns).set(set).where(eq(crawlRuns.id, runId)))
}

/**
 * Cost guard: takes one page from the run's page budget. False when the
 * budget is spent (the caller skips the fetch). Atomic across workers.
 */
export async function reserveCrawlPage(db: Database, runId: string): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .update(crawlRuns)
      .set({ pagesFetched: sql`${crawlRuns.pagesFetched} + 1` })
      .where(
        and(
          eq(crawlRuns.id, runId),
          sql`${crawlRuns.pagesFetched} < ${crawlRuns.maxPages}`,
          eq(crawlRuns.status, 'running'),
        ),
      )
      .returning({ id: crawlRuns.id }),
  )
  return rows.length === 1
}

/**
 * Cost guard: reserves an upper bound of tokens for one LLM call. False when
 * used + reserved + estimate would exceed the run's token budget.
 */
export async function reserveCrawlTokens(
  db: Database,
  runId: string,
  estimate: number,
): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .update(crawlRuns)
      .set({ llmTokensReserved: sql`${crawlRuns.llmTokensReserved} + ${estimate}` })
      .where(
        and(
          eq(crawlRuns.id, runId),
          eq(crawlRuns.status, 'running'),
          sql`${crawlRuns.llmInputTokens} + ${crawlRuns.llmOutputTokens} + ${crawlRuns.llmTokensReserved} + ${estimate} <= ${crawlRuns.maxLlmTokens}`,
        ),
      )
      .returning({ id: crawlRuns.id }),
  )
  return rows.length === 1
}

/** Releases a reservation and records what the call really used (0/0 when it failed). */
export async function settleCrawlTokens(
  db: Database,
  runId: string,
  s: { estimate: number; inputTokens: number; outputTokens: number },
): Promise<void> {
  await withCrawler(db, (tx) =>
    tx
      .update(crawlRuns)
      .set({
        llmTokensReserved: sql`greatest(${crawlRuns.llmTokensReserved} - ${s.estimate}, 0)`,
        llmInputTokens: sql`${crawlRuns.llmInputTokens} + ${s.inputTokens}`,
        llmOutputTokens: sql`${crawlRuns.llmOutputTokens} + ${s.outputTokens}`,
        llmCalls: sql`${crawlRuns.llmCalls} + 1`,
      })
      .where(eq(crawlRuns.id, runId)),
  )
}

/** Ends a run once. Returns false when it had already ended. */
export async function finishCrawlRun(
  db: Database,
  runId: string,
  status: Exclude<CrawlRunStatus, 'running'>,
  stopReason: string | null = null,
): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .update(crawlRuns)
      .set({
        status,
        stopReason: stopReason ? assertCode(stopReason) : null,
        finishedAt: new Date(),
      })
      .where(and(eq(crawlRuns.id, runId), eq(crawlRuns.status, 'running')))
      .returning({ id: crawlRuns.id }),
  )
  return rows.length === 1
}

/** Records a snapshot; the same content seen again only refreshes last_seen_at. */
export async function saveCrawlSnapshot(db: Database, s: SnapshotMeta): Promise<void> {
  await saveCrawlSnapshots(db, [s])
}

/**
 * Upserts snapshot rows in one statement (a page and its images). The first fetch of these
 * bytes under this reference is kept; the run and last_seen_at move forward.
 *
 * In the same transaction, any garbage-collection mark of their blobs is removed (ADR 0034).
 * The DELETE waits on the row lock a running collection holds on the mark, so a blob is either
 * deleted before this snapshot commits (and the caller's put() that follows uploads it again)
 * or not deleted at all. Callers write the bytes only after this returns.
 */
export async function saveCrawlSnapshots(
  db: Database,
  list: readonly SnapshotMeta[],
): Promise<void> {
  if (list.length === 0) return
  // One row per key (ON CONFLICT cannot touch a row twice); the first occurrence wins.
  const byKey = new Map<string, SnapshotMeta>()
  for (const s of list) if (!byKey.has(s.key)) byKey.set(s.key, s)
  const rows = [...byKey.values()]
  const shas = [...new Set(rows.map((s) => s.sha256))]
  await withCrawler(db, async (tx) => {
    await tx.execute(
      sql`delete from crawl_blob_gc where sha256 in (${sql.join(
        shas.map((x) => sql`${x}`),
        sql`, `,
      )})`,
    )
    await tx
      .insert(crawlSnapshots)
      .values(
        rows.map((s) => ({
          ...s,
          fetchedAt: new Date(s.fetchedAt),
          publishedAt: s.publishedAt ? new Date(s.publishedAt) : null,
        })),
      )
      .onConflictDoUpdate({
        target: crawlSnapshots.key,
        set: { lastSeenAt: sql`now()`, runId: sql`excluded.run_id` },
      })
  })
}

export async function getCrawlSnapshot(db: Database, key: string): Promise<SnapshotMeta | null> {
  const [r] = await withCrawler(db, (tx) =>
    tx.select().from(crawlSnapshots).where(eq(crawlSnapshots.key, key)),
  )
  if (!r) return null
  return {
    key: r.key,
    runId: r.runId,
    source: r.source as CrawlSource,
    sourceRef: r.sourceRef,
    url: r.url,
    kind: r.kind,
    contentType: r.contentType,
    byteSize: r.byteSize,
    sha256: r.sha256,
    httpStatus: r.httpStatus,
    fetchedAt: r.fetchedAt.toISOString(),
    publishedAt: iso(r.publishedAt),
    related: r.related,
  }
}

/** True when a job with this idempotency key already had its effect. */
export async function isCrawlJobDone(db: Database, key: string): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx.select({ key: crawlJobKeys.key }).from(crawlJobKeys).where(eq(crawlJobKeys.key, key)),
  )
  return rows.length === 1
}

/** Marks a job's effect as done. Returns false when another worker got there first. */
export async function markCrawlJobDone(
  db: Database,
  input: { key: string; queue: string; runId: string | null; outcome: string | null },
): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .insert(crawlJobKeys)
      .values(input)
      .onConflictDoNothing()
      .returning({ key: crawlJobKeys.key }),
  )
  return rows.length === 1
}

/**
 * Per-host rate limit shared by all workers: reserves the host's next request
 * slot (at least `intervalMs` after the previous one) and returns how many ms
 * the caller must wait before sending.
 */
export async function reserveHostSlot(
  db: Database,
  host: string,
  intervalMs: number,
): Promise<number> {
  const interval = `${Math.max(0, Math.round(intervalMs))} milliseconds`
  const rows = await withCrawler(db, (tx) =>
    tx
      .insert(crawlHostSlots)
      .values({ host, nextSlotAt: sql`now() + ${interval}::interval` })
      .onConflictDoUpdate({
        target: crawlHostSlots.host,
        set: {
          nextSlotAt: sql`greatest(${crawlHostSlots.nextSlotAt}, now()) + ${interval}::interval`,
        },
      })
      .returning({
        waitMs: sql<number>`greatest(0, extract(epoch from (${crawlHostSlots.nextSlotAt} - ${interval}::interval - now())) * 1000)::int`,
      }),
  )
  return Number(rows[0]?.waitMs ?? 0)
}
