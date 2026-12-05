import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { withCrawler } from '../crawler'
import type { ContentStore } from '../blobs/store'
import { rowsOf } from '../venue-truth/repository/tx'
import {
  crawlCutoffs,
  DEFAULT_CRAWL_RETENTION,
  validateCrawlRetention,
  type CrawlRetentionConfig,
} from './domain'

/*
 * Crawl retention (ADR 0034), the `crawl_retention` job, as scm_crawler, in short batches.
 * Observations are append-only (ADR 0015) and are not touched.
 *
 * 1. Snapshot retention (scm_crawler): snapshot rows not seen since the cutoff go, unless they
 *    are the latest of their source reference or a kept page lists them as related. Their
 *    evidence keys in older observations then point at nothing: raw documents are kept for
 *    the retention period, the facts and their source stay.
 * 2. Blob marks: a blob no snapshot references any more gets a crawl_blob_gc mark (same
 *    transaction as the delete, after it, so the check sees it).
 * 3. Blob collection: marks older than the grace period are locked (FOR UPDATE SKIP LOCKED),
 *    re-checked, and either cleared (referenced again) or the bytes are deleted from the
 *    content store and the mark removed. A snapshot write deletes the mark first and waits
 *    on that lock, and writes its bytes after it commits, so bytes are never lost.
 * 4. Job keys older than their cutoff go (the queue is long done with them).
 */

export type CrawlRetentionResult = {
  snapshotsDeleted: number
  blobsMarked: number
  blobsDeleted: number
  blobMarksCleared: number
  jobKeysDeleted: number
}

/**
 * Marks the blobs among `shas` that no snapshot row references any more, in the caller's
 * transaction (after its deletes, so the check sees them). Collected by collectBlobs after
 * the grace period. Returns the shas marked. Also used by social retention (ADR 0033).
 */
export async function markUnreferencedBlobs(tx: Tx, shas: readonly string[]): Promise<string[]> {
  const unique = [...new Set(shas)]
  if (unique.length === 0) return []
  const list = sql.join(
    unique.map((x) => sql`${x}`),
    sql`, `,
  )
  const rows = rowsOf<{ sha256: string }>(
    await tx.execute(sql`
      insert into crawl_blob_gc (sha256)
      select x.sha from unnest(array[${list}]::text[]) as x(sha)
      where not exists (select 1 from crawl_snapshots s where s.sha256 = x.sha)
      on conflict (sha256) do nothing
      returning sha256`),
  )
  return rows.map((r) => r.sha256)
}

/** Steps 1 and 2. Returns rows deleted and blobs marked. */
export async function expireSnapshots(
  db: Database,
  opts: { now: Date; config?: CrawlRetentionConfig },
): Promise<{ deleted: number; marked: number }> {
  const config = validateCrawlRetention(opts.config ?? DEFAULT_CRAWL_RETENTION)
  const cutoff = crawlCutoffs(opts.now, config).snapshots
  if (!cutoff) return { deleted: 0, marked: 0 }
  let deleted = 0
  let marked = 0
  for (;;) {
    const r = await withCrawler(db, async (tx) => {
      const gone = rowsOf<{ sha256: string }>(
        await tx.execute(sql`
          delete from crawl_snapshots s
          where s.key in (
            select c.key from crawl_snapshots c
            where c.last_seen_at < ${cutoff.toISOString()}::timestamptz
              and exists (select 1 from crawl_snapshots n
                          where n.source = c.source and n.source_ref = c.source_ref
                            and n.last_seen_at > c.last_seen_at)
              and not exists (select 1 from crawl_snapshots p
                              where p.related <> '[]'::jsonb and p.related @> jsonb_build_array(c.key))
            order by c.last_seen_at
            limit ${config.batchSize}
            for update skip locked)
          returning s.sha256`),
      )
      const m = await markUnreferencedBlobs(
        tx,
        gone.map((g) => g.sha256),
      )
      return { deleted: gone.length, marked: m.length }
    })
    deleted += r.deleted
    marked += r.marked
    if (r.deleted < config.batchSize) break
  }
  return { deleted, marked }
}

/** Step 3. Deletes the bytes of blobs that stayed unreferenced for the grace period. */
export async function collectBlobs(
  db: Database,
  blobs: ContentStore,
  opts: { now: Date; config?: CrawlRetentionConfig; marksPerTx?: number },
): Promise<{ deleted: number; cleared: number }> {
  const config = validateCrawlRetention(opts.config ?? DEFAULT_CRAWL_RETENTION)
  const due = crawlCutoffs(opts.now, config).blobMarks.toISOString()
  const per = opts.marksPerTx ?? 50
  let deleted = 0
  let cleared = 0
  for (;;) {
    const r = await withCrawler(db, async (tx) => {
      const marks = rowsOf<{ sha256: string; referenced: boolean }>(
        await tx.execute(sql`
          select g.sha256,
                 exists (select 1 from crawl_snapshots s where s.sha256 = g.sha256) as referenced
          from crawl_blob_gc g
          where g.marked_at <= ${due}::timestamptz
          order by g.marked_at
          limit ${per}
          for update of g skip locked`),
      )
      let d = 0
      let c = 0
      for (const m of marks) {
        if (m.referenced) c++
        else {
          // Bytes in Postgres go in this transaction (no second connection, and atomic with
          // the mark); any other store is called while the mark stays locked.
          if (blobs.kind === 'postgres') {
            await tx.execute(sql`delete from blob_objects where sha256 = ${m.sha256}`)
          } else {
            await blobs.delete(m.sha256)
          }
          d++
        }
        await tx.execute(sql`delete from crawl_blob_gc where sha256 = ${m.sha256}`)
      }
      return { n: marks.length, d, c }
    })
    deleted += r.d
    cleared += r.c
    if (r.n < per) break
  }
  return { deleted, cleared }
}

/** Step 4. */
export async function expireCrawlJobKeys(
  db: Database,
  opts: { now: Date; config?: CrawlRetentionConfig },
): Promise<number> {
  const config = validateCrawlRetention(opts.config ?? DEFAULT_CRAWL_RETENTION)
  const cutoff = crawlCutoffs(opts.now, config).jobKeys
  if (!cutoff) return 0
  let removed = 0
  for (;;) {
    const n = rowsOf(
      await withCrawler(db, (tx) =>
        tx.execute(sql`
          delete from crawl_job_keys where key in (
            select key from crawl_job_keys
            where completed_at < ${cutoff.toISOString()}::timestamptz
            limit ${config.batchSize})
          returning key`),
      ),
    ).length
    removed += n
    if (n < config.batchSize) break
  }
  return removed
}

/** The whole job. Without a content store the blob collection is skipped (marks stay). */
export async function runCrawlRetention(
  db: Database,
  opts: { now: Date; config?: CrawlRetentionConfig; blobs: ContentStore | null },
): Promise<CrawlRetentionResult> {
  const config = validateCrawlRetention(opts.config ?? DEFAULT_CRAWL_RETENTION)
  const snaps = await expireSnapshots(db, { now: opts.now, config })
  const gc = opts.blobs
    ? await collectBlobs(db, opts.blobs, { now: opts.now, config })
    : { deleted: 0, cleared: 0 }
  const jobKeysDeleted = await expireCrawlJobKeys(db, { now: opts.now, config })
  return {
    snapshotsDeleted: snaps.deleted,
    blobsMarked: snaps.marked,
    blobsDeleted: gc.deleted,
    blobMarksCleared: gc.cleared,
    jobKeysDeleted,
  }
}
