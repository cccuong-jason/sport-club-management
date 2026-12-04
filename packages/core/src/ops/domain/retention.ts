/*
 * Retention (ADR 0031): how long history is kept. Starting values; config only.
 */

export type RetentionConfig = {
  /** domain_events with no pending consumer work. 13 months (ADR 0029). */
  eventsDays: number
  attemptsDays: number
  /** Finished deliveries (sent, failed, cancelled, digested). */
  deliveriesDays: number
  jobRunsDays: number
  /** Rows per delete batch (each its own short transaction). */
  batchSize: number
  /** Most batches per table per run, so one run stays bounded. */
  maxBatches: number
}

export const DEFAULT_RETENTION: RetentionConfig = {
  eventsDays: 395,
  attemptsDays: 90,
  deliveriesDays: 90,
  jobRunsDays: 30,
  batchSize: 1000,
  maxBatches: 100,
}

export const RETENTION_TABLES = [
  'domain_events',
  'notification_delivery_attempts',
  'notification_deliveries',
  'job_runs',
] as const
export type RetentionTable = (typeof RETENTION_TABLES)[number]

const DAY_MS = 86_400_000

export function validateRetention(c: RetentionConfig): RetentionConfig {
  for (const k of ['eventsDays', 'attemptsDays', 'deliveriesDays', 'jobRunsDays'] as const) {
    if (!Number.isInteger(c[k]) || c[k] < 1)
      throw new RangeError(`${k} must be a whole number >= 1`)
  }
  if (!Number.isInteger(c.batchSize) || c.batchSize < 1 || c.batchSize > 10_000) {
    throw new RangeError('batchSize must be 1..10000')
  }
  if (!Number.isInteger(c.maxBatches) || c.maxBatches < 1) {
    throw new RangeError('maxBatches must be >= 1')
  }
  return c
}

/** Rows older than these instants may go. */
export function retentionCutoffs(now: Date, c: RetentionConfig): Record<RetentionTable, Date> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS)
  return {
    domain_events: before(c.eventsDays),
    notification_delivery_attempts: before(c.attemptsDays),
    notification_deliveries: before(c.deliveriesDays),
    job_runs: before(c.jobRunsDays),
  }
}

/**
 * The smallest UUIDv7 of a millisecond: ids below it were generated earlier. Lets a
 * delete walk the primary key instead of an unindexed timestamp.
 */
export function uuidv7Floor(at: Date): string {
  const ms = Math.max(0, Math.floor(at.getTime()))
  const hex = ms.toString(16).padStart(12, '0').slice(-12)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-0000-0000-000000000000`
}

/**
 * Archive object key for one batch: derived from its first and last ids only, so a retry
 * of the same batch overwrites the same object. UUIDv7 ids keep keys in time order.
 */
export function archiveKey(table: RetentionTable, firstId: string, lastId: string) {
  return `retention/${table}/${firstId}_${lastId}.jsonl.gz`
}
