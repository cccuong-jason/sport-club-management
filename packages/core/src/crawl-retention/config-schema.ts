import { z } from 'zod'
import { DEFAULT_CRAWL_RETENTION, type CrawlRetentionConfig } from './domain'

/* Crawl retention (ADR 0034) as the config-store module `crawl_retention` (ADR 0044). */

const days = z.int().min(0).max(100_000)

export const CrawlRetentionConfigSchema = z.strictObject({
  snapshotDays: days,
  jobKeyDays: days,
  blobGraceHours: days,
  batchSize: z.int().min(1).max(100_000),
}) satisfies z.ZodType<CrawlRetentionConfig>

export { DEFAULT_CRAWL_RETENTION }
