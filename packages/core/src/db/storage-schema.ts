import { sql } from 'drizzle-orm'
import { check, customType, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/*
 * Storage infrastructure (ADR 0034). Global, no club data, no personal data. Written by the
 * worker as scm_crawler only (RLS forced, no grants to scm_app).
 *
 * - blob_objects: the Postgres implementation of the content store (tests, tiny dev setups).
 *   Production keeps bytes in object storage; this table stays empty there.
 * - crawl_blob_gc: blobs no snapshot references any more, waiting out a grace period before
 *   their bytes are deleted. A snapshot write removes the mark of its blob in the same
 *   transaction, under the mark's row lock, so a blob that becomes referenced again is never
 *   deleted (see crawl retention).
 */

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
})

const SHA = `'^[0-9a-f]{64}$'`

export const blobObjects = pgTable(
  'blob_objects',
  {
    sha256: text('sha256').primaryKey(),
    byteSize: integer('byte_size').notNull(),
    storedSize: integer('stored_size').notNull(),
    data: bytea('data').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('blob_objects_sha_ck', sql`${t.sha256} ~ ${sql.raw(SHA)}`),
    check('blob_objects_sizes_ck', sql`${t.byteSize} >= 0 and ${t.storedSize} > 0`),
    check('blob_objects_stored_ck', sql`octet_length(${t.data}) = ${t.storedSize}`),
  ],
)

export const crawlBlobGc = pgTable(
  'crawl_blob_gc',
  {
    sha256: text('sha256').primaryKey(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('crawl_blob_gc_sha_ck', sql`${t.sha256} ~ ${sql.raw(SHA)}`),
    // Query: due marks, oldest first (retention).
    index('crawl_blob_gc_marked_idx').on(t.markedAt),
  ],
)

export const STORAGE_TABLES = ['blob_objects', 'crawl_blob_gc'] as const
