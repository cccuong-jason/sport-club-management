import { eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { crawlSnapshots } from '../../db/crawler-schema'
import { assertSha256, decodeBlob } from '../../blobs/domain'
import { blobStoreChoice, BlobStoreConfigError, contentStoreFor } from '../../blobs/env'
import { rowsOf, withVenueReader } from '../../venue-truth/repository/tx'
import { decodeSnapshot, maskedSnapshot, phoneCandidates, type SnapshotText } from '../domain/text'
import { OpsPortalError } from '../domain/errors'
import type { OpsSnapshotMeta } from './runs'
import { withOpsPortal } from './tx'

/*
 * The raw snapshot viewer (ADR 0044): a snapshot's bytes from the content store (ADR 0034),
 * shown as text with personal data masked (domain/text.ts); numbers a venue lists publicly in
 * venue truth stay visible. Read-only.
 */

export type SnapshotBytes = { get(sha256: string): Promise<Uint8Array | null> }

/** Raw documents kept in Postgres, read as scm_ops_portal. */
export function pgSnapshotBytes(db: Database): SnapshotBytes {
  return {
    async get(sha256) {
      assertSha256(sha256)
      const rows = await withOpsPortal(db, (tx) =>
        tx.execute(sql`select data from blob_objects where sha256 = ${sha256}`),
      )
      const row = rowsOf<{ data: Uint8Array | string }>(rows)[0]
      if (!row) return null
      const data =
        typeof row.data === 'string'
          ? Uint8Array.from(Buffer.from(row.data.replace(/^\\x/, ''), 'hex'))
          : row.data
      return decodeBlob(data, sha256)
    },
  }
}

/**
 * Where the web and API read raw documents: the store CRAWL_BLOB_STORE names (s3, postgres or
 * fs), or a directory when only CRAWL_STORAGE_DIR is set. Null when neither is set or the
 * settings are incomplete: the viewer then answers snapshot_store_unavailable.
 */
export function snapshotBytesFromEnv(
  db: Database,
  env: Record<string, string | undefined>,
): SnapshotBytes | null {
  if (!env.CRAWL_BLOB_STORE?.trim() && !env.CRAWL_STORAGE_DIR?.trim()) return null
  try {
    const choice = blobStoreChoice(env, env.CRAWL_STORAGE_DIR || '')
    if (choice.kind === 'postgres') return pgSnapshotBytes(db)
    if (choice.kind === 'fs' && !choice.dir) return null
    return contentStoreFor(choice)
  } catch (e) {
    if (e instanceof BlobStoreConfigError) return null
    throw e
  }
}

export type OpsSnapshotView = OpsSnapshotMeta & { runId: string | null; content: SnapshotText }

/**
 * Which of these numbers (E.164) a live venue lists publicly: a `phone` or `zalo` fact in venue
 * truth, read as scm_app like any public venue read (ADR 0015).
 */
export async function listedVenuePhones(
  db: Database,
  candidates: readonly string[],
): Promise<Set<string>> {
  if (candidates.length === 0) return new Set()
  const rows = await withVenueReader(db, (tx) =>
    tx.execute(sql`
      select distinct f.value #>> '{}' as phone
      from venue_facts f
      join venues v on v.id = f.venue_id
      where f.field in ('phone', 'zalo')
        and v.merged_into_id is null
        and jsonb_typeof(f.value) = 'string'
        and f.value #>> '{}' in (${sql.join(
          candidates.map((c) => sql`${c}`),
          sql`, `,
        )})`),
  )
  return new Set(rowsOf<{ phone: string }>(rows).map((r) => r.phone))
}

export async function getOpsSnapshot(
  db: Database,
  bytes: SnapshotBytes | null,
  key: string,
): Promise<OpsSnapshotView> {
  const [row] = await withOpsPortal(db, (tx) =>
    tx.select().from(crawlSnapshots).where(eq(crawlSnapshots.key, key)),
  )
  if (!row) throw new OpsPortalError('snapshot_not_found')
  if (!bytes) throw new OpsPortalError('snapshot_store_unavailable')
  let data: Uint8Array | null
  try {
    data = await bytes.get(row.sha256)
  } catch {
    throw new OpsPortalError('snapshot_store_unavailable')
  }
  // The row outlived its bytes (retention collected them): say so rather than fail.
  let content: SnapshotText = { kind: 'gone' }
  if (data) {
    const decoded = decodeSnapshot(data, row.contentType)
    const listed =
      decoded.kind === 'plain'
        ? await listedVenuePhones(db, phoneCandidates(decoded.text))
        : new Set<string>()
    content = maskedSnapshot(decoded, listed)
  }
  return {
    key: row.key,
    runId: row.runId,
    source: row.source,
    sourceRef: row.sourceRef,
    url: row.url,
    kind: row.kind,
    contentType: row.contentType,
    byteSize: row.byteSize,
    httpStatus: row.httpStatus,
    fetchedAt: row.fetchedAt.toISOString(),
    content,
  }
}
