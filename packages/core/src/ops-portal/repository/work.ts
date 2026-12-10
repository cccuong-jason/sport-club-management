import { and, asc, desc, eq, gt, lt, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { crawlCells, crawlFrontier, crawlSources } from '../../db/crawl-registry-schema'
import { hasRole, type OpsActor } from '../domain/actor'
import { clampLimit, decodeCursor, encodeCursor } from '../domain/cursor'
import { OpsPortalError } from '../domain/errors'
import { audit, withOpsPortal } from './tx'

/*
 * The crawl's work lists in the ops portal (ADR 0044): the URL frontier and the per-unit cells
 * (ADR 0035). Operators browse them, re-queue an entry (due now, attempts and error cleared) or
 * mark it done (due again after its source's recrawl days). An entry a run holds under a live
 * lease is refused (409): the run owns it until the lease ends.
 */

const DAY_MS = 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const FRONTIER_STATUSES = ['queued', 'claimed', 'done', 'failed'] as const
export const CELL_STATUSES = ['pending', 'running', 'done', 'failed'] as const

export type OpsFrontierEntry = {
  id: string
  url: string
  host: string
  sourceId: string
  originSourceId: string
  areaId: string | null
  priority: number
  status: (typeof FRONTIER_STATUSES)[number]
  attempts: number
  dueAt: string | null
  leaseUntil: string | null
  lastErrorCode: string | null
  lastFetchedAt: string | null
  updatedAt: string
}

const iso = (d: Date | null) => d?.toISOString() ?? null

const toEntry = (r: typeof crawlFrontier.$inferSelect): OpsFrontierEntry => ({
  id: r.id,
  url: r.canonicalUrl,
  host: r.host,
  sourceId: r.sourceId,
  originSourceId: r.originSourceId,
  areaId: r.areaId,
  priority: r.priority,
  status: r.status as OpsFrontierEntry['status'],
  attempts: r.attempts,
  dueAt: iso(r.dueAt),
  leaseUntil: iso(r.leaseUntil),
  lastErrorCode: r.lastErrorCode,
  lastFetchedAt: iso(r.lastFetchedAt),
  updatedAt: r.updatedAt.toISOString(),
})

export type FrontierQuery = {
  cursor?: string
  limit?: number
  sourceId?: string
  status?: OpsFrontierEntry['status']
  host?: string
  areaId?: string
}

/** Newest first (UUIDv7 ids). */
export async function listOpsFrontier(
  db: Database,
  q: FrontierQuery = {},
): Promise<{ items: OpsFrontierEntry[]; nextCursor: string | null }> {
  if (q.cursor !== undefined && !UUID.test(q.cursor)) return { items: [], nextCursor: null }
  const limit = clampLimit(q.limit)
  const rows = await withOpsPortal(db, (tx) =>
    tx
      .select()
      .from(crawlFrontier)
      .where(
        and(
          q.cursor ? lt(crawlFrontier.id, q.cursor) : undefined,
          q.sourceId ? eq(crawlFrontier.sourceId, q.sourceId) : undefined,
          q.status ? eq(crawlFrontier.status, q.status) : undefined,
          q.host ? eq(crawlFrontier.host, q.host.toLowerCase()) : undefined,
          q.areaId ? eq(crawlFrontier.areaId, q.areaId) : undefined,
        ),
      )
      .orderBy(desc(crawlFrontier.id))
      .limit(limit + 1),
  )
  const page = rows.slice(0, limit).map(toEntry)
  return { items: page, nextCursor: rows.length > limit ? page[page.length - 1]!.id : null }
}

const leased = (leaseUntil: Date | null, now: Date) =>
  leaseUntil !== null && leaseUntil.getTime() > now.getTime()

async function recrawlDaysOf(tx: Tx, sourceId: string): Promise<number> {
  const [s] = await tx
    .select({ days: crawlSources.recrawlDays })
    .from(crawlSources)
    .where(eq(crawlSources.id, sourceId))
  return s?.days ?? 30
}

export type WorkAction = 'requeue' | 'done'

/** Re-queues a frontier entry or marks it done. Audited with the row before and after. */
export async function updateOpsFrontierEntry(
  db: Database,
  actor: OpsActor,
  id: string,
  action: WorkAction,
  now: Date = new Date(),
): Promise<OpsFrontierEntry> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  if (!UUID.test(id)) throw new OpsPortalError('frontier_entry_not_found')
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx
      .select()
      .from(crawlFrontier)
      .where(eq(crawlFrontier.id, id))
      .for('update')
    if (!before) throw new OpsPortalError('frontier_entry_not_found')
    if (before.status === 'claimed' && leased(before.leaseUntil, now)) {
      throw new OpsPortalError('frontier_entry_leased')
    }
    const set =
      action === 'requeue'
        ? { status: 'queued', dueAt: now, attempts: 0, lastErrorCode: null }
        : {
            status: 'done',
            dueAt: new Date(now.getTime() + (await recrawlDaysOf(tx, before.sourceId)) * DAY_MS),
            lastErrorCode: null,
          }
    const [after] = await tx
      .update(crawlFrontier)
      .set({ ...set, leaseRunId: null, leaseUntil: null, updatedAt: sql`now()` })
      .where(eq(crawlFrontier.id, id))
      .returning()
    const pick = (r: typeof crawlFrontier.$inferSelect) => ({
      status: r.status,
      dueAt: iso(r.dueAt),
      attempts: r.attempts,
      lastErrorCode: r.lastErrorCode,
    })
    await audit(tx, actor, {
      action: action === 'requeue' ? 'frontier_requeued' : 'frontier_marked_done',
      targetType: 'crawl_frontier',
      targetId: id,
      before: pick(before),
      after: pick(after!),
    })
    return toEntry(after!)
  })
}

// ---------------------------------------------------------------------------------------
// Cells

export type OpsCell = {
  areaId: string
  sourceId: string
  cellKey: string
  status: (typeof CELL_STATUSES)[number]
  attempts: number
  dueAt: string | null
  leaseUntil: string | null
  lastRunId: string | null
  lastErrorCode: string | null
  found: number
  finishedAt: string | null
  updatedAt: string
}

const toCell = (r: typeof crawlCells.$inferSelect): OpsCell => ({
  areaId: r.areaId,
  sourceId: r.sourceId,
  cellKey: r.cellKey,
  status: r.status as OpsCell['status'],
  attempts: r.attempts,
  dueAt: iso(r.dueAt),
  leaseUntil: iso(r.leaseUntil),
  lastRunId: r.lastRunId,
  lastErrorCode: r.lastErrorCode,
  found: r.found,
  finishedAt: iso(r.finishedAt),
  updatedAt: r.updatedAt.toISOString(),
})

export type CellQuery = {
  cursor?: string
  limit?: number
  areaId?: string
  sourceId?: string
  status?: OpsCell['status']
}

/** In key order (area, source, cell), keyset-paginated. */
export async function listOpsCells(
  db: Database,
  q: CellQuery = {},
): Promise<{ items: OpsCell[]; nextCursor: string | null }> {
  const limit = clampLimit(q.limit)
  const key = decodeCursor(q.cursor, 3)
  if (q.cursor && !key) return { items: [], nextCursor: null }
  const rows = await withOpsPortal(db, (tx) => {
    const [a, s, c] = (key ?? []).map(String)
    const after = key
      ? or(
          gt(crawlCells.areaId, a!),
          and(eq(crawlCells.areaId, a!), gt(crawlCells.sourceId, s!)),
          and(eq(crawlCells.areaId, a!), eq(crawlCells.sourceId, s!), gt(crawlCells.cellKey, c!)),
        )
      : undefined
    return tx
      .select()
      .from(crawlCells)
      .where(
        and(
          after,
          q.areaId ? eq(crawlCells.areaId, q.areaId) : undefined,
          q.sourceId ? eq(crawlCells.sourceId, q.sourceId) : undefined,
          q.status ? eq(crawlCells.status, q.status) : undefined,
        ),
      )
      .orderBy(asc(crawlCells.areaId), asc(crawlCells.sourceId), asc(crawlCells.cellKey))
      .limit(limit + 1)
  })
  const page = rows.slice(0, limit).map(toCell)
  const last = page[page.length - 1]
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor([last.areaId, last.sourceId, last.cellKey]) : null,
  }
}

export type CellRef = { areaId: string; sourceId: string; cellKey: string }

/** Re-queues a cell (due now) or marks it done (due after the source's recrawl days). Audited. */
export async function updateOpsCell(
  db: Database,
  actor: OpsActor,
  ref: CellRef,
  action: WorkAction,
  now: Date = new Date(),
): Promise<OpsCell> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  const where = and(
    eq(crawlCells.areaId, ref.areaId),
    eq(crawlCells.sourceId, ref.sourceId),
    eq(crawlCells.cellKey, ref.cellKey),
  )
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx.select().from(crawlCells).where(where).for('update')
    if (!before) throw new OpsPortalError('cell_not_found')
    if (before.status === 'running' && leased(before.leaseUntil, now)) {
      throw new OpsPortalError('cell_leased')
    }
    const set =
      action === 'requeue'
        ? { status: 'pending', dueAt: now, attempts: 0, lastErrorCode: null }
        : {
            status: 'done',
            dueAt: new Date(now.getTime() + (await recrawlDaysOf(tx, ref.sourceId)) * DAY_MS),
            lastErrorCode: null,
            finishedAt: now,
          }
    const [after] = await tx
      .update(crawlCells)
      .set({ ...set, leaseRunId: null, leaseUntil: null, updatedAt: sql`now()` })
      .where(where)
      .returning()
    const pick = (r: typeof crawlCells.$inferSelect) => ({
      status: r.status,
      dueAt: iso(r.dueAt),
      attempts: r.attempts,
      lastErrorCode: r.lastErrorCode,
    })
    await audit(tx, actor, {
      action: action === 'requeue' ? 'cell_requeued' : 'cell_marked_done',
      targetType: 'crawl_cell',
      targetId: `${ref.areaId}/${ref.sourceId}/${ref.cellKey}`,
      before: pick(before),
      after: pick(after!),
    })
    return toCell(after!)
  })
}
