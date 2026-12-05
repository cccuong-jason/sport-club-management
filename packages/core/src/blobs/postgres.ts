import { sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { withCrawler } from '../crawler'
import { rowsOf } from '../venue-truth/repository/tx'
import { assertSha256, decodeBlob, encodeBlob, type BlobPut } from './domain'
import type { ContentStore } from './store'

/**
 * Blobs in Postgres (`blob_objects`, bytea), as scm_crawler. For tests and small dev setups:
 * every byte counts against the database size, so production uses object storage.
 * Concurrent puts of the same bytes are safe (ON CONFLICT DO NOTHING).
 */
export function pgContentStore(db: Database): ContentStore {
  return {
    kind: 'postgres',
    async put(bytes): Promise<BlobPut> {
      const { sha256, stored } = await encodeBlob(bytes)
      const inserted = await withCrawler(db, (tx) =>
        tx.execute(sql`
          insert into blob_objects (sha256, byte_size, stored_size, data)
          values (${sha256}, ${bytes.byteLength}, ${stored.byteLength}, ${stored})
          on conflict (sha256) do nothing
          returning sha256`),
      )
      return {
        sha256,
        byteSize: bytes.byteLength,
        storedSize: stored.byteLength,
        created: rowsOf(inserted).length === 1,
      }
    },
    async get(sha256) {
      assertSha256(sha256)
      const rows = await withCrawler(db, (tx) =>
        tx.execute(sql`select data from blob_objects where sha256 = ${sha256}`),
      )
      const row = rowsOf<{ data: Uint8Array | string }>(rows)[0]
      if (!row) return null
      return decodeBlob(toBytes(row.data), sha256)
    },
    async has(sha256) {
      assertSha256(sha256)
      const rows = await withCrawler(db, (tx) =>
        tx.execute(sql`select 1 from blob_objects where sha256 = ${sha256}`),
      )
      return rowsOf(rows).length === 1
    },
    async delete(sha256) {
      assertSha256(sha256)
      await withCrawler(db, (tx) =>
        tx.execute(sql`delete from blob_objects where sha256 = ${sha256}`),
      )
    },
  }
}

/** bytea arrives as bytes (PGlite, postgres.js) or, from some paths, as `\x...` hex text. */
function toBytes(v: Uint8Array | string): Uint8Array {
  if (typeof v !== 'string') return new Uint8Array(v)
  return new Uint8Array(Buffer.from(v.startsWith('\\x') ? v.slice(2) : v, 'hex'))
}
