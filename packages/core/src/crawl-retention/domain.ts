/*
 * Crawl data at scale (ADR 0034): how long crawler bookkeeping is kept. Only the crawler's own
 * tables are trimmed (snapshot rows, their raw bytes, job keys). Observations are append-only
 * (ADR 0015) and are never removed here.
 */

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export type CrawlRetentionConfig = {
  /** Snapshots not seen for this long, and not the latest of their reference, go (0 = never). */
  snapshotDays: number
  /** Crawl job idempotency keys older than this go (0 = never). */
  jobKeyDays: number
  /** Unreferenced blobs wait this long before their bytes are deleted. */
  blobGraceHours: number
  /** Rows per statement / marks per transaction. */
  batchSize: number
}

export const DEFAULT_CRAWL_RETENTION: CrawlRetentionConfig = {
  snapshotDays: 180,
  jobKeyDays: 30,
  blobGraceHours: 24,
  batchSize: 1000,
}

export class CrawlRetentionConfigError extends Error {
  constructor(readonly field: keyof CrawlRetentionConfig) {
    super(`invalid crawl retention setting: ${field}`)
    this.name = 'CrawlRetentionConfigError'
  }
}

/** Whole numbers; days and grace may be 0 (off / no grace), batches at least 1. */
export function validateCrawlRetention(c: CrawlRetentionConfig): CrawlRetentionConfig {
  for (const k of Object.keys(DEFAULT_CRAWL_RETENTION) as (keyof CrawlRetentionConfig)[]) {
    const v = c[k]
    const min = k === 'batchSize' ? 1 : 0
    if (!Number.isInteger(v) || v < min || v > 100_000) throw new CrawlRetentionConfigError(k)
  }
  return c
}

export type CrawlCutoffs = {
  snapshots: Date | null
  jobKeys: Date | null
  /** Marks older than this may have their blob deleted. */
  blobMarks: Date
}

export function crawlCutoffs(now: Date, c: CrawlRetentionConfig): CrawlCutoffs {
  const days = (n: number) => (n === 0 ? null : new Date(now.getTime() - n * DAY_MS))
  return {
    snapshots: days(c.snapshotDays),
    jobKeys: days(c.jobKeyDays),
    blobMarks: new Date(now.getTime() - c.blobGraceHours * HOUR_MS),
  }
}
