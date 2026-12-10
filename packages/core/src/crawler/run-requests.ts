import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { crawlAreas, crawlRunRequests } from '../db/ops-portal-schema'
import {
  toRunRequest,
  type OpsRunRequest,
  type RunRequestResult,
} from '../ops-portal/repository/runs'
import { withCrawler } from './role'

/*
 * The worker's side of the ops portal (ADR 0044), as scm_crawler: claim the run requests
 * operators made, record what each source did, and copy the areas config into crawl_areas.
 *
 * A claim sets claimed_at and keeps the row pending, so a worker that dies while starting runs
 * leaves a claim that expires (`claimTtlMinutes`) and another worker takes it over. Starting a
 * run twice is harmless only if it never happens: finish() is conditional on the claim it made.
 */

export const RUN_REQUEST_RULES = { claimTtlMinutes: 10, batch: 10 } as const

export async function claimRunRequests(
  db: Database,
  now: Date,
  limit: number = RUN_REQUEST_RULES.batch,
): Promise<OpsRunRequest[]> {
  const stale = new Date(now.getTime() - RUN_REQUEST_RULES.claimTtlMinutes * 60_000)
  return withCrawler(db, async (tx) => {
    const due = await tx
      .select({ id: crawlRunRequests.id })
      .from(crawlRunRequests)
      .where(
        and(
          eq(crawlRunRequests.status, 'pending'),
          or(isNull(crawlRunRequests.claimedAt), lt(crawlRunRequests.claimedAt, stale)),
        ),
      )
      .orderBy(crawlRunRequests.requestedAt, crawlRunRequests.id)
      .limit(Math.max(1, limit))
      .for('update', { skipLocked: true })
    if (due.length === 0) return []
    const rows = await tx
      .update(crawlRunRequests)
      .set({ claimedAt: now })
      .where(
        inArray(
          crawlRunRequests.id,
          due.map((d) => d.id),
        ),
      )
      .returning()
    return rows
      .map(toRunRequest)
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id))
  })
}

/**
 * Records each source's outcome. The request is `started` when at least one run started,
 * `failed` when none did. False when the claim was lost (another worker took it over, or an
 * operator cancelled it in between): the caller's runs then stand, but the row is not touched.
 */
export async function finishRunRequest(
  db: Database,
  request: Pick<OpsRunRequest, 'id' | 'claimedAt'>,
  results: Record<string, RunRequestResult>,
  now: Date,
): Promise<boolean> {
  if (!request.claimedAt) return false
  const started = Object.values(results).some((r) => 'runId' in r)
  const rows = await withCrawler(db, (tx) =>
    tx
      .update(crawlRunRequests)
      .set({ status: started ? 'started' : 'failed', results, finishedAt: now })
      .where(
        and(
          eq(crawlRunRequests.id, request.id),
          eq(crawlRunRequests.status, 'pending'),
          sql`${crawlRunRequests.claimedAt} = ${request.claimedAt}::timestamptz`,
        ),
      )
      .returning({ id: crawlRunRequests.id }),
  )
  return rows.length === 1
}

export type CrawlAreaDefinition = {
  id: string
  name: string
  nameEn: string | null
  kind: string
  provinceId: string | null
}

/** Copies the areas config in (insert or update by id). Areas removed from the file stay. */
export async function syncCrawlAreas(
  db: Database,
  areas: readonly CrawlAreaDefinition[],
): Promise<void> {
  if (areas.length === 0) return
  await withCrawler(db, (tx) =>
    tx
      .insert(crawlAreas)
      .values(areas.map((a) => ({ ...a })))
      .onConflictDoUpdate({
        target: crawlAreas.id,
        set: {
          name: sql`excluded.name`,
          nameEn: sql`excluded.name_en`,
          kind: sql`excluded.kind`,
          provinceId: sql`excluded.province_id`,
          updatedAt: sql`now()`,
        },
      }),
  )
}
