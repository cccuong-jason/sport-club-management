import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

/*
 * Content-addressed blobs (ADR 0034). A blob is named by the sha256 of its raw bytes and
 * stored gzip-compressed; every read is decompressed and checked against its name, so a
 * corrupted or swapped object is an error, never wrong data. The database keeps metadata only
 * (crawl_snapshots: sha256, size, content type); bytes live in object storage.
 */

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export const SHA256_HEX = /^[0-9a-f]{64}$/

/** Upper bound of one blob (the crawler caps documents at 5 MB; images at 3 MB). */
export const MAX_BLOB_BYTES = 16 * 1024 * 1024

export type BlobPut = {
  sha256: string
  /** Raw size. */
  byteSize: number
  /** Size at rest (gzip). */
  storedSize: number
  /** False when the blob was already stored (nothing was written). */
  created: boolean
}

export class BlobError extends Error {
  constructor(
    readonly code: 'blob_invalid_name' | 'blob_too_large' | 'blob_corrupt' | 'blob_store_failed',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'BlobError'
  }
}

export function blobSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function assertSha256(name: string): void {
  if (!SHA256_HEX.test(name)) throw new BlobError('blob_invalid_name', 'expected 64 hex digits')
}

/** Object key: `<prefix>/sha256/ab/cd/<sha256>.gz` (two fan-out levels for listing tools). */
export function blobKey(sha256: string, prefix = 'blobs'): string {
  assertSha256(sha256)
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(prefix)) {
    throw new BlobError('blob_invalid_name', 'prefix')
  }
  return `${prefix}/sha256/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.gz`
}

/** Raw bytes to their name and gzip form. */
export async function encodeBlob(
  bytes: Uint8Array,
): Promise<{ sha256: string; stored: Uint8Array }> {
  if (bytes.byteLength > MAX_BLOB_BYTES) {
    throw new BlobError('blob_too_large', `${bytes.byteLength} bytes`)
  }
  const stored = new Uint8Array(await gzipAsync(bytes, { level: 6 }))
  return { sha256: blobSha256(bytes), stored }
}

/** Stored gzip bytes back to raw bytes, checked against the name they were read under. */
export async function decodeBlob(stored: Uint8Array, sha256: string): Promise<Uint8Array> {
  let raw: Uint8Array
  try {
    raw = new Uint8Array(await gunzipAsync(stored, { maxOutputLength: MAX_BLOB_BYTES }))
  } catch {
    throw new BlobError('blob_corrupt', `${sha256.slice(0, 12)}: not gzip`)
  }
  if (blobSha256(raw) !== sha256) {
    throw new BlobError('blob_corrupt', `${sha256.slice(0, 12)}: content does not match its name`)
  }
  return raw
}
