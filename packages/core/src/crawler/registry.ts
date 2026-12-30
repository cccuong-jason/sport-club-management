import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { crawlCells, crawlFrontier, crawlSources } from '../db/crawl-registry-schema'
import { uuidv7 } from '../db/uuidv7'
import { rowsOf } from '../venue-truth/repository/tx'
import {
  adaptRecrawl,
  type AdaptState,
  type RecrawlBounds,
} from '../crawl-coverage/domain/schedule'
import { withCrawler } from './role'

/*
 * Source registry, per-unit discovery state and the URL frontier for apps/worker (ADR 0035).
 * Same rules as the run log: global data, every query as scm_crawler. The worker adapts these
 * functions to @scm/crawler's SourceRegistry, CellStore and Frontier interfaces; the in-memory
 * versions there and these share the claim rules (tested against each other).
 *
 * Claims are race-safe: rows are locked with FOR UPDATE SKIP LOCKED, so two workers claiming
 * the same units or URLs at once split them instead of both taking them.
 */

// ---------------------------------------------------------------------------------------
// Sources

export type CrawlSourceDefinition = {
  id: string
  adapter:
    | 'osm'
    | 'google_places'
    | 'web_page'
    | 'web_search'
    | 'directory'
    | 'osm_extract'
    | 'commoncrawl'
    | 'overture'
    | 'exa'
    | 'stub'
  candidateSource: string
  description: string
  baseUrl: string | null
  allowedPaths: string[]
  rateLimitMs: number
  robotsPolicy: 'respect' | 'own_service' | 'dataset_download'
  enabled: boolean
  granularity: 'area' | 'cell' | 'locality'
  cellSizeKm: number | null
  recrawlDays: number
  priority: number
  settings: Record<string, unknown>
  /** probation (ADR 0048): kept out of corroboration and publication. Default trusted. */
  trust?: 'trusted' | 'probation'
}

export type CrawlSourceRow = Omit<CrawlSourceDefinition, 'trust'> & {
  trust: 'trusted' | 'probation'
  lastRunId: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastStats: Record<string, number>
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

function toSource(r: typeof crawlSources.$inferSelect): CrawlSourceRow {
  return {
    id: r.id,
    adapter: r.adapter as CrawlSourceDefinition['adapter'],
    candidateSource: r.candidateSource,
    description: r.description,
    baseUrl: r.baseUrl,
    allowedPaths: r.allowedPaths,
    rateLimitMs: r.rateLimitMs,
    robotsPolicy: r.robotsPolicy as CrawlSourceDefinition['robotsPolicy'],
    enabled: r.enabled,
    granularity: r.granularity as CrawlSourceDefinition['granularity'],
    cellSizeKm: r.cellSizeM === null ? null : r.cellSizeM / 1000,
    recrawlDays: r.recrawlDays,
    priority: r.priority,
    settings: r.settings,
    trust: r.trust === 'probation' ? 'probation' : 'trusted',
    lastRunId: r.lastRunId,
    lastRunAt: iso(r.lastRunAt),
    lastStatus: r.lastStatus,
    lastStats: r.lastStats,
  }
}

/**
 * Copies definitions in: new rows as given; existing rows take everything except `enabled`
 * (the operator's switch in the database wins) and the last-run projection.
 */
export async function syncCrawlSources(db: Database, defs: CrawlSourceDefinition[]): Promise<void> {
  if (defs.length === 0) return
  await withCrawler(db, async (tx) => {
    for (const d of defs) {
      const values = {
        id: d.id,
        adapter: d.adapter,
        candidateSource: d.candidateSource,
        description: d.description,
        baseUrl: d.baseUrl,
        allowedPaths: d.allowedPaths,
        rateLimitMs: d.rateLimitMs,
        robotsPolicy: d.robotsPolicy,
        enabled: d.enabled,
        granularity: d.granularity,
        cellSizeM: d.cellSizeKm === null ? null : Math.round(d.cellSizeKm * 1000),
        recrawlDays: d.recrawlDays,
        priority: d.priority,
        settings: d.settings,
        trust: d.trust ?? 'trusted',
      }
      const { id: _id, enabled: _enabled, ...update } = values
      await tx
        .insert(crawlSources)
        .values(values)
        .onConflictDoUpdate({ target: crawlSources.id, set: { ...update, updatedAt: sql`now()` } })
    }
  })
}

export async function listCrawlSources(db: Database): Promise<CrawlSourceRow[]> {
  const rows = await withCrawler(db, (tx) =>
    tx.select().from(crawlSources).orderBy(crawlSources.id),
  )
  return rows.map(toSource)
}

/** The operator's switch. Returns false for an unknown source. */
export async function setCrawlSourceEnabled(
  db: Database,
  id: string,
  enabled: boolean,
): Promise<boolean> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .update(crawlSources)
      .set({ enabled, updatedAt: sql`now()` })
      .where(eq(crawlSources.id, id))
      .returning({ id: crawlSources.id }),
  )
  return rows.length === 1
}

/** Projects a finished run onto its source (a later run wins over an earlier one). */
export async function recordCrawlSourceRun(
  db: Database,
  id: string,
  run: {
    runId: string
    status: 'succeeded' | 'failed' | 'stopped'
    finishedAt: string
    stats: Record<string, number>
  },
): Promise<void> {
  const at = new Date(run.finishedAt)
  await withCrawler(db, (tx) =>
    tx
      .update(crawlSources)
      .set({
        lastRunId: run.runId,
        lastRunAt: at,
        lastStatus: run.status,
        lastStats: run.stats,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(crawlSources.id, id),
          sql`(${crawlSources.lastRunAt} is null or ${crawlSources.lastRunAt} <= ${at.toISOString()}::timestamptz)`,
        ),
      ),
  )
}

// ---------------------------------------------------------------------------------------
// Cells

export type CrawlCellStatus = 'pending' | 'running' | 'done' | 'failed'

export type CrawlCell = {
  areaId: string
  sourceId: string
  cellKey: string
  status: CrawlCellStatus
  cursor: unknown
  attempts: number
  dueAt: string | null
  leaseRunId: string | null
  leaseUntil: string | null
  lastRunId: string | null
  lastErrorCode: string | null
  found: number
  finishedAt: string | null
} & Omit<AdaptState, 'priority'>

export const CELL_RULES = {
  /** A finished unit due within this many minutes counts as due (schedules fire early). */
  dueGraceMinutes: 6 * 60,
  backoffBaseMinutes: 60,
  backoffMaxMinutes: 7 * 24 * 60,
} as const

const cellBackoff = (attempts: number) =>
  Math.min(
    CELL_RULES.backoffBaseMinutes * 2 ** Math.max(0, attempts - 1),
    CELL_RULES.backoffMaxMinutes,
  )

function toCell(r: typeof crawlCells.$inferSelect): CrawlCell {
  return {
    areaId: r.areaId,
    sourceId: r.sourceId,
    cellKey: r.cellKey,
    status: r.status as CrawlCellStatus,
    cursor: r.cursor ?? null,
    attempts: r.attempts,
    dueAt: iso(r.dueAt),
    leaseRunId: r.leaseRunId,
    leaseUntil: iso(r.leaseUntil),
    lastRunId: r.lastRunId,
    lastErrorCode: r.lastErrorCode,
    found: r.found,
    finishedAt: iso(r.finishedAt),
    ...adaptOf(r),
  }
}

/** The adaptive columns (ADR 0036) of a cell or frontier row. */
function adaptOf(r: {
  recrawlHours: number | null
  unchangedStreak: number
  changeCount: number
  lastChangedAt: Date | null
  adaptedRunId: string | null
  adaptBaseHours: number | null
  adaptChanged: boolean
}): Omit<AdaptState, 'priority'> {
  return {
    recrawlHours: r.recrawlHours,
    unchangedStreak: r.unchangedStreak,
    changeCount: r.changeCount,
    lastChangedAt: iso(r.lastChangedAt),
    adaptedRunId: r.adaptedRunId,
    adaptBaseHours: r.adaptBaseHours,
    adaptChanged: r.adaptChanged,
  }
}

/** The columns an adapted state writes. */
const adaptColumns = (a: AdaptState) => ({
  recrawlHours: a.recrawlHours,
  unchangedStreak: a.unchangedStreak,
  changeCount: a.changeCount,
  lastChangedAt: a.lastChangedAt ? new Date(a.lastChangedAt) : null,
  adaptedRunId: a.adaptedRunId,
  adaptBaseHours: a.adaptBaseHours,
  adaptChanged: a.adaptChanged,
})

const addHours = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000)

function claimable(c: typeof crawlCells.$inferSelect, now: Date, force: boolean): boolean {
  const t = now.getTime()
  if (c.status === 'running') return c.leaseUntil === null || c.leaseUntil.getTime() <= t
  if (force) return true
  const grace = c.status === 'done' ? CELL_RULES.dueGraceMinutes * 60_000 : 0
  return c.dueAt === null || c.dueAt.getTime() <= t + grace
}

const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000)
const CODE = /^[a-z][a-z0-9_]{0,63}$/
const code = (c: string) => (CODE.test(c) ? c : 'internal_error')

/**
 * Creates rows for unseen keys and claims the due ones, in key order, at most `limit`.
 * Rows another worker holds locked right now count as not due.
 */
export async function claimCrawlCells(
  db: Database,
  runId: string,
  areaId: string,
  sourceId: string,
  keys: string[],
  now: Date,
  opts: { leaseMinutes: number; force: boolean; limit?: number },
): Promise<{ claimed: string[]; notDue: number; deferred: number }> {
  const unique = [...new Set(keys)]
  const out = { claimed: [] as string[], notDue: 0, deferred: 0 }
  if (unique.length === 0) return out
  await withCrawler(db, async (tx) => {
    await tx
      .insert(crawlCells)
      .values(unique.map((cellKey) => ({ areaId, sourceId, cellKey })))
      .onConflictDoNothing()
    const rows = await tx
      .select()
      .from(crawlCells)
      .where(
        and(
          eq(crawlCells.areaId, areaId),
          eq(crawlCells.sourceId, sourceId),
          inArray(crawlCells.cellKey, unique),
        ),
      )
      .for('update', { skipLocked: true })
    const byKey = new Map(rows.map((r) => [r.cellKey, r]))
    const take: string[] = []
    for (const key of unique) {
      const r = byKey.get(key)
      if (!r || !claimable(r, now, opts.force)) {
        out.notDue++
        continue
      }
      if (opts.limit !== undefined && take.length >= opts.limit) {
        out.deferred++
        continue
      }
      take.push(key)
    }
    if (take.length) {
      await tx
        .update(crawlCells)
        .set({
          status: 'running',
          leaseRunId: runId,
          leaseUntil: addMinutes(now, opts.leaseMinutes),
          lastRunId: runId,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(crawlCells.areaId, areaId),
            eq(crawlCells.sourceId, sourceId),
            inArray(crawlCells.cellKey, take),
          ),
        )
    }
    out.claimed = take
  })
  return out
}

export async function getCrawlCell(
  db: Database,
  areaId: string,
  sourceId: string,
  key: string,
): Promise<CrawlCell | null> {
  const [r] = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(crawlCells)
      .where(
        and(
          eq(crawlCells.areaId, areaId),
          eq(crawlCells.sourceId, sourceId),
          eq(crawlCells.cellKey, key),
        ),
      ),
  )
  return r ? toCell(r) : null
}

/** The row, when this run still holds its lease. */
const heldCell = (areaId: string, sourceId: string, key: string, runId: string) =>
  and(
    eq(crawlCells.areaId, areaId),
    eq(crawlCells.sourceId, sourceId),
    eq(crawlCells.cellKey, key),
    eq(crawlCells.status, 'running'),
    eq(crawlCells.leaseRunId, runId),
  )

export async function checkpointCrawlCell(
  db: Database,
  areaId: string,
  sourceId: string,
  key: string,
  runId: string,
  cursor: unknown,
  found: number,
): Promise<void> {
  await withCrawler(db, (tx) =>
    tx
      .update(crawlCells)
      .set({
        cursor: cursor ?? null,
        found: sql`${crawlCells.found} + ${Math.max(0, Math.floor(found))}`,
        updatedAt: sql`now()`,
      })
      .where(heldCell(areaId, sourceId, key, runId)),
  )
}

export async function finishCrawlCell(
  db: Database,
  areaId: string,
  sourceId: string,
  key: string,
  runId: string,
  now: Date,
  recrawlDays: number,
): Promise<void> {
  const at = now.toISOString()
  await withCrawler(db, (tx) =>
    tx
      .update(crawlCells)
      .set({
        status: 'done',
        cursor: null,
        attempts: 0,
        // The unit's adaptive interval (ADR 0036), else the source's days.
        dueAt: sql`${at}::timestamptz + make_interval(hours => coalesce(${crawlCells.recrawlHours}, ${Math.round(recrawlDays * 24)}))`,
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: null,
        finishedAt: now,
        updatedAt: sql`now()`,
      })
      .where(heldCell(areaId, sourceId, key, runId)),
  )
}

/**
 * The run's change outcome for a unit (ADR 0036): adapts its interval once per run; a finished
 * unit's due time moves, a running one keeps the interval for finishCrawlCell. False when the
 * unit is unknown or another run claimed it since.
 */
export async function adaptCrawlCell(
  db: Database,
  areaId: string,
  sourceId: string,
  key: string,
  runId: string,
  changed: boolean,
  bounds: RecrawlBounds,
  now: Date,
): Promise<boolean> {
  return withCrawler(db, async (tx) => {
    const where = and(
      eq(crawlCells.areaId, areaId),
      eq(crawlCells.sourceId, sourceId),
      eq(crawlCells.cellKey, key),
      eq(crawlCells.lastRunId, runId),
    )
    const [r] = await tx.select().from(crawlCells).where(where).for('update')
    if (!r) return false
    const next = adaptRecrawl(adaptOf(r), { runId, changed, bounds, now })
    if (!next.write) return true
    const due =
      r.status === 'done' ? { dueAt: addHours(r.finishedAt ?? now, next.state.recrawlHours!) } : {}
    await tx
      .update(crawlCells)
      .set({ ...adaptColumns(next.state), ...due, updatedAt: sql`now()` })
      .where(where)
    return true
  })
}

/** Failed for this run: keeps the cursor, due again after a backoff. */
export async function failCrawlCell(
  db: Database,
  areaId: string,
  sourceId: string,
  key: string,
  runId: string,
  errorCode: string,
  now: Date,
): Promise<void> {
  await withCrawler(db, async (tx) => {
    const [r] = await tx
      .select()
      .from(crawlCells)
      .where(heldCell(areaId, sourceId, key, runId))
      .for('update')
    if (!r) return
    const attempts = r.attempts + 1
    await tx
      .update(crawlCells)
      .set({
        status: 'failed',
        attempts,
        dueAt: addMinutes(now, cellBackoff(attempts)),
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: code(errorCode),
        updatedAt: sql`now()`,
      })
      .where(heldCell(areaId, sourceId, key, runId))
  })
}

// ---------------------------------------------------------------------------------------
// Frontier

export type FrontierStatus = 'queued' | 'claimed' | 'done' | 'failed'

export type FrontierEntry = {
  id: string
  url: string
  canonicalUrl: string
  host: string
  sourceId: string
  originSourceId: string
  areaId: string | null
  priority: number
  status: FrontierStatus
  attempts: number
  dueAt: string | null
  leaseRunId: string | null
  leaseUntil: string | null
  etag: string | null
  lastModified: string | null
  contentSha256: string | null
  lastErrorCode: string | null
  lastFetchedAt: string | null
} & Omit<AdaptState, 'priority'>

/** A URL to add: the caller canonicalised it (the crawler owns URL rules). */
export type FrontierOfferRow = {
  url: string
  canonicalUrl: string
  host: string
  sourceId: string
  originSourceId: string
  areaId: string | null
  priority: number
}

export const FRONTIER_RULES = {
  maxAttempts: 5,
  backoffBaseMinutes: 30,
  backoffMaxMinutes: 7 * 24 * 60,
  permanentRetryDays: 30,
} as const

const frontierBackoff = (attempts: number) =>
  Math.min(
    FRONTIER_RULES.backoffBaseMinutes * 2 ** Math.max(0, attempts - 1),
    FRONTIER_RULES.backoffMaxMinutes,
  )

function toEntry(r: typeof crawlFrontier.$inferSelect): FrontierEntry {
  return {
    id: r.id,
    url: r.url,
    canonicalUrl: r.canonicalUrl,
    host: r.host,
    sourceId: r.sourceId,
    originSourceId: r.originSourceId,
    areaId: r.areaId,
    priority: r.priority,
    status: r.status as FrontierStatus,
    attempts: r.attempts,
    dueAt: iso(r.dueAt),
    leaseRunId: r.leaseRunId,
    leaseUntil: iso(r.leaseUntil),
    etag: r.etag,
    lastModified: r.lastModified,
    contentSha256: r.contentSha256,
    lastErrorCode: r.lastErrorCode,
    lastFetchedAt: iso(r.lastFetchedAt),
    ...adaptOf(r),
  }
}

const byPriority = (a: FrontierEntry, b: FrontierEntry) =>
  b.priority - a.priority ||
  (a.dueAt ?? '').localeCompare(b.dueAt ?? '') ||
  a.id.localeCompare(b.id)

/**
 * Claims due rows among `where` for the run: highest priority first, then oldest due, at
 * most `perHost` per host and `limit` in all. Locked rows (another worker's claim in flight)
 * are skipped.
 */
async function claimWhere(
  tx: Tx,
  where: ReturnType<typeof sql>,
  runId: string,
  now: Date,
  opts: { leaseMinutes: number; perHost: number; limit?: number },
): Promise<FrontierEntry[]> {
  // Raw SQL: timestamps go as ISO text with a cast (postgres.js refuses Date parameters).
  const at = now.toISOString()
  const lease = addMinutes(now, opts.leaseMinutes).toISOString()
  const limit = opts.limit ?? 1_000_000
  const result = await tx.execute(sql`
    with locked as (
      select id, host, priority, due_at from crawl_frontier
      where ${where}
        and case when status = 'claimed' then lease_until <= ${at}::timestamptz else due_at <= ${at}::timestamptz end
      for update skip locked
    ),
    ranked as (
      select id, priority, due_at,
        row_number() over (partition by host order by priority desc, due_at asc, id asc) as rn
      from locked
    ),
    picked as (
      select id from ranked where rn <= ${opts.perHost}
      order by priority desc, due_at asc, id asc
      limit ${limit}
    )
    update crawl_frontier f
       set status = 'claimed', lease_run_id = ${runId}, lease_until = ${lease}::timestamptz, updated_at = now()
      from picked where f.id = picked.id
    returning f.id`)
  const ids = rowsOf<{ id: string }>(result).map((r) => r.id)
  if (ids.length === 0) return []
  const claimed = await tx.select().from(crawlFrontier).where(inArray(crawlFrontier.id, ids))
  return claimed.map(toEntry).sort(byPriority)
}

/**
 * Adds URLs once per canonical URL (a later offer only raises the priority), then claims for
 * the run those that are due.
 */
export async function offerFrontier(
  db: Database,
  runId: string,
  offers: FrontierOfferRow[],
  now: Date,
  opts: { leaseMinutes: number; perHost: number },
): Promise<FrontierEntry[]> {
  // One row per canonical URL: the first offer's URL and source, the highest priority.
  const byUrl = new Map<string, FrontierOfferRow>()
  for (const o of offers) {
    const seen = byUrl.get(o.canonicalUrl)
    byUrl.set(o.canonicalUrl, seen ? { ...seen, priority: Math.max(seen.priority, o.priority) } : o)
  }
  const unique = [...byUrl.values()]
  if (unique.length === 0) return []
  return withCrawler(db, async (tx) => {
    const touched: string[] = []
    for (const o of unique) {
      const priority = Math.max(0, Math.min(100, Math.round(o.priority)))
      const [row] = await tx
        .insert(crawlFrontier)
        .values({
          id: uuidv7(now.getTime()),
          url: o.url,
          canonicalUrl: o.canonicalUrl,
          host: o.host,
          sourceId: o.sourceId,
          originSourceId: o.originSourceId,
          areaId: o.areaId,
          priority,
          status: 'queued',
          dueAt: now,
        })
        .onConflictDoUpdate({
          target: crawlFrontier.canonicalUrl,
          set: { priority: sql`greatest(${crawlFrontier.priority}, ${priority})` },
        })
        .returning({ id: crawlFrontier.id })
      touched.push(row!.id)
    }
    const ids = sql.join(
      touched.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
    return claimWhere(tx, sql`id in (${ids})`, runId, now, opts)
  })
}

/** Claims due entries an earlier run of this origin source and area left behind. */
export async function claimDueFrontier(
  db: Database,
  runId: string,
  filter: { originSourceId: string; areaId: string; limit: number },
  now: Date,
  opts: { leaseMinutes: number; perHost: number },
): Promise<FrontierEntry[]> {
  return withCrawler(db, (tx) =>
    claimWhere(
      tx,
      sql`origin_source_id = ${filter.originSourceId} and area_id = ${filter.areaId}`,
      runId,
      now,
      { ...opts, limit: filter.limit },
    ),
  )
}

export async function getFrontierEntry(db: Database, id: string): Promise<FrontierEntry | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const [r] = await withCrawler(db, (tx) =>
    tx.select().from(crawlFrontier).where(eq(crawlFrontier.id, id)),
  )
  return r ? toEntry(r) : null
}

const heldEntry = (id: string, runId: string) =>
  and(
    eq(crawlFrontier.id, id),
    eq(crawlFrontier.status, 'claimed'),
    eq(crawlFrontier.leaseRunId, runId),
  )

/** Fetched (or 304): validators stored (kept on 304), due again after `recrawlDays`. */
export async function completeFrontier(
  db: Database,
  id: string,
  runId: string,
  r: {
    notModified: boolean
    etag: string | null
    lastModified: string | null
    contentSha256: string | null
    recrawlDays: number
  },
  now: Date,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  const validators = r.notModified
    ? {}
    : {
        etag: r.etag?.slice(0, 500) ?? null,
        lastModified: r.lastModified?.slice(0, 100) ?? null,
        contentSha256: r.contentSha256,
      }
  const at = now.toISOString()
  await withCrawler(db, (tx) =>
    tx
      .update(crawlFrontier)
      .set({
        ...validators,
        status: 'done',
        attempts: 0,
        // The page's adaptive interval (ADR 0036), else the source's days.
        dueAt: sql`${at}::timestamptz + make_interval(hours => coalesce(${crawlFrontier.recrawlHours}, ${Math.round(r.recrawlDays * 24)}))`,
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: null,
        lastFetchedAt: now,
        updatedAt: sql`now()`,
      })
      .where(heldEntry(id, runId)),
  )
}

/** Failed for this run: retryable failures back off until the attempt limit; others wait. */
export async function failFrontier(
  db: Database,
  id: string,
  runId: string,
  errorCode: string,
  retryable: boolean,
  now: Date,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  await withCrawler(db, async (tx) => {
    const [e] = await tx.select().from(crawlFrontier).where(heldEntry(id, runId)).for('update')
    if (!e) return
    const attempts = e.attempts + 1
    const giveUp = !retryable || attempts >= FRONTIER_RULES.maxAttempts
    await tx
      .update(crawlFrontier)
      .set({
        status: giveUp ? 'failed' : 'queued',
        attempts,
        dueAt: addMinutes(
          now,
          giveUp ? FRONTIER_RULES.permanentRetryDays * 24 * 60 : frontierBackoff(attempts),
        ),
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: code(errorCode),
        updatedAt: sql`now()`,
      })
      .where(heldEntry(id, runId))
  })
}

/**
 * The run's change outcome for a fetched page (ADR 0036): adapts its interval and priority
 * once per run and moves the due time of a finished fetch. False when the entry is unknown,
 * was never fetched, or another run holds it.
 */
export async function adaptFrontierEntry(
  db: Database,
  id: string,
  runId: string,
  changed: boolean,
  bounds: RecrawlBounds,
  now: Date,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  return withCrawler(db, async (tx) => {
    const [e] = await tx.select().from(crawlFrontier).where(eq(crawlFrontier.id, id)).for('update')
    if (!e || e.lastFetchedAt === null) return false
    if (e.status === 'claimed' && e.leaseRunId !== runId) return false
    const next = adaptRecrawl(
      { ...adaptOf(e), priority: e.priority },
      { runId, changed, bounds, now },
    )
    if (!next.write) return true
    const due =
      e.status === 'done' ? { dueAt: addHours(e.lastFetchedAt, next.state.recrawlHours!) } : {}
    await tx
      .update(crawlFrontier)
      .set({
        ...adaptColumns(next.state),
        priority: next.state.priority ?? e.priority,
        ...due,
        updatedAt: sql`now()`,
      })
      .where(eq(crawlFrontier.id, id))
    return true
  })
}
