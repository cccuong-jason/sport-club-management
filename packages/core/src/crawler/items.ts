import { and, eq, inArray, max, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { crawlItemEvents, crawlSourceItems } from '../db/crawl-registry-schema'
import { withCrawler } from './role'

/*
 * What a dataset source listed per area on its last run (ADR 0038), for apps/worker. A run of
 * an OSM extract source lists every object of its area; reconcileCrawlItems() compares that
 * list with the previous one and records the transitions:
 *
 *   first_seen   a ref never listed before for this source and area
 *   not_seen     a ref listed last time and missing now (never a deletion)
 *   seen_again   a ref that was not_seen and is listed again
 *
 * crawl_item_events is the append-only log; crawl_source_items the projection (one row per
 * item and its status). Runs of one (source, area) are serialised by a transaction-scoped
 * advisory lock, and a run with an older dataset version than the last one changes nothing.
 * Global crawler data like the rest of the registry: every query as scm_crawler.
 */

export type CrawlItemStatus = 'present' | 'not_seen'
export type CrawlItemEvent = 'first_seen' | 'not_seen' | 'seen_again'

export type ReconcileCrawlItems = {
  sourceId: string
  areaId: string
  /** Dataset version, ISO 8601. */
  version: string
  runId: string | null
  now: Date
  refs: readonly string[]
  /** False: compute the diff only (dry runs). */
  commit: boolean
}

export type CrawlItemDiff = {
  firstSeen: string[]
  seenAgain: string[]
  notSeen: string[]
  unchanged: number
  stale: boolean
}

export type CrawlSourceItem = {
  itemRef: string
  status: CrawlItemStatus
  version: string
  firstSeenAt: string
  lastSeenAt: string
  notSeenSince: string | null
}

const BATCH = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function chunks<T>(list: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += BATCH) out.push(list.slice(i, i + BATCH))
  return out
}

/** The diff (pure): previous statuses by ref against the refs listed now. */
export function diffCrawlItems(
  previous: ReadonlyMap<string, CrawlItemStatus>,
  refs: readonly string[],
): Omit<CrawlItemDiff, 'stale'> {
  const now = new Set(refs)
  const out = {
    firstSeen: [] as string[],
    seenAgain: [] as string[],
    notSeen: [] as string[],
    unchanged: 0,
  }
  for (const ref of now) {
    const was = previous.get(ref)
    if (was === undefined) out.firstSeen.push(ref)
    else if (was === 'not_seen') out.seenAgain.push(ref)
    else out.unchanged++
  }
  for (const [ref, status] of previous)
    if (status === 'present' && !now.has(ref)) out.notSeen.push(ref)
  out.firstSeen.sort()
  out.seenAgain.sort()
  out.notSeen.sort()
  return out
}

export class CrawlItemsError extends Error {
  constructor(readonly code: 'invalid_ref' | 'invalid_version') {
    super(code)
    this.name = 'CrawlItemsError'
  }
}

export async function reconcileCrawlItems(
  db: Database,
  input: ReconcileCrawlItems,
): Promise<CrawlItemDiff> {
  const version = new Date(input.version)
  if (Number.isNaN(version.getTime())) throw new CrawlItemsError('invalid_version')
  const refs = [...new Set(input.refs)]
  if (refs.some((r) => r.length === 0 || r.length > 200)) throw new CrawlItemsError('invalid_ref')
  const runId = input.runId && UUID.test(input.runId) ? input.runId : null
  const where = and(
    eq(crawlSourceItems.sourceId, input.sourceId),
    eq(crawlSourceItems.areaId, input.areaId),
  )
  return withCrawler(db, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`crawl_items:${input.sourceId}:${input.areaId}`}))`,
    )
    const [last] = await tx
      .select({ v: max(crawlSourceItems.version) })
      .from(crawlSourceItems)
      .where(where)
    if (last?.v && last.v.getTime() > version.getTime()) {
      return { firstSeen: [], seenAgain: [], notSeen: [], unchanged: 0, stale: true }
    }
    const rows = await tx
      .select({ ref: crawlSourceItems.itemRef, status: crawlSourceItems.status })
      .from(crawlSourceItems)
      .where(where)
    const diff = diffCrawlItems(
      new Map(rows.map((r) => [r.ref, r.status as CrawlItemStatus])),
      refs,
    )
    if (!input.commit) return { ...diff, stale: false }

    for (const part of chunks(refs)) {
      await tx
        .insert(crawlSourceItems)
        .values(
          part.map((itemRef) => ({
            sourceId: input.sourceId,
            areaId: input.areaId,
            itemRef,
            status: 'present',
            version,
            firstSeenAt: input.now,
            lastSeenAt: input.now,
            notSeenSince: null,
            lastRunId: runId,
          })),
        )
        .onConflictDoUpdate({
          target: [crawlSourceItems.sourceId, crawlSourceItems.areaId, crawlSourceItems.itemRef],
          set: {
            status: 'present',
            version,
            lastSeenAt: input.now,
            notSeenSince: null,
            lastRunId: runId,
            updatedAt: sql`now()`,
          },
        })
    }
    for (const part of chunks(diff.notSeen)) {
      await tx
        .update(crawlSourceItems)
        .set({
          status: 'not_seen',
          version,
          notSeenSince: input.now,
          lastRunId: runId,
          updatedAt: sql`now()`,
        })
        .where(and(where, inArray(crawlSourceItems.itemRef, part)))
    }
    const events = [
      ...diff.firstSeen.map((r) => [r, 'first_seen'] as const),
      ...diff.seenAgain.map((r) => [r, 'seen_again'] as const),
      ...diff.notSeen.map((r) => [r, 'not_seen'] as const),
    ]
    for (const part of chunks(events)) {
      await tx.insert(crawlItemEvents).values(
        part.map(([itemRef, event]) => ({
          sourceId: input.sourceId,
          areaId: input.areaId,
          itemRef,
          event,
          version,
          runId,
        })),
      )
    }
    return { ...diff, stale: false }
  })
}

/** The items of one source and area (operators, tests). */
export async function listCrawlSourceItems(
  db: Database,
  sourceId: string,
  areaId: string,
): Promise<CrawlSourceItem[]> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(crawlSourceItems)
      .where(and(eq(crawlSourceItems.sourceId, sourceId), eq(crawlSourceItems.areaId, areaId)))
      .orderBy(crawlSourceItems.itemRef),
  )
  return rows.map((r) => ({
    itemRef: r.itemRef,
    status: r.status as CrawlItemStatus,
    version: r.version.toISOString(),
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    notSeenSince: r.notSeenSince?.toISOString() ?? null,
  }))
}

/** The event log of one source and area, oldest first (operators, tests). */
export async function listCrawlItemEvents(
  db: Database,
  sourceId: string,
  areaId: string,
): Promise<{ itemRef: string; event: CrawlItemEvent; version: string; runId: string | null }[]> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(crawlItemEvents)
      .where(and(eq(crawlItemEvents.sourceId, sourceId), eq(crawlItemEvents.areaId, areaId)))
      .orderBy(crawlItemEvents.id),
  )
  return rows.map((r) => ({
    itemRef: r.itemRef,
    event: r.event as CrawlItemEvent,
    version: r.version.toISOString(),
    runId: r.runId,
  }))
}
