import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import { assertSha256, BlobError, blobKey, decodeBlob, encodeBlob, type BlobPut } from './domain'

/**
 * Raw documents by content (ADR 0034). put() is idempotent: the same bytes are stored once.
 * get() returns the raw bytes (checked) or null; delete() of a missing blob is a no-op.
 */
export interface ContentStore {
  readonly kind: 'memory' | 'fs' | 's3' | 'postgres'
  put(bytes: Uint8Array): Promise<BlobPut>
  get(sha256: string): Promise<Uint8Array | null>
  has(sha256: string): Promise<boolean>
  delete(sha256: string): Promise<void>
}

/** Shared put(): name, skip when present, otherwise write the gzip form. */
async function putVia(
  bytes: Uint8Array,
  has: (sha: string) => Promise<boolean>,
  write: (sha: string, stored: Uint8Array) => Promise<void>,
): Promise<BlobPut> {
  const { sha256, stored } = await encodeBlob(bytes)
  if (await has(sha256)) {
    return { sha256, byteSize: bytes.byteLength, storedSize: stored.byteLength, created: false }
  }
  await write(sha256, stored)
  return { sha256, byteSize: bytes.byteLength, storedSize: stored.byteLength, created: true }
}

/** In memory (tests, dry runs). `stored` exposes the gzip bytes for corruption tests. */
export function memoryContentStore() {
  const stored = new Map<string, Uint8Array>()
  const store: ContentStore & { stored: Map<string, Uint8Array>; size(): number } = {
    kind: 'memory',
    stored,
    size: () => stored.size,
    put: (bytes) =>
      putVia(
        bytes,
        async (sha) => stored.has(sha),
        async (sha, s) => void stored.set(sha, s),
      ),
    async get(sha256) {
      assertSha256(sha256)
      const s = stored.get(sha256)
      return s ? decodeBlob(s, sha256) : null
    },
    async has(sha256) {
      assertSha256(sha256)
      return stored.has(sha256)
    },
    async delete(sha256) {
      assertSha256(sha256)
      stored.delete(sha256)
    },
  }
  return store
}

/** Local disk (development). Writes go to a temp file first, then rename: no torn blobs. */
export function fsContentStore(root: string): ContentStore {
  const pathOf = (sha: string) => join(root, blobKey(sha, 'blobs'))
  const has = async (sha: string) => {
    assertSha256(sha)
    try {
      await stat(pathOf(sha))
      return true
    } catch {
      return false
    }
  }
  return {
    kind: 'fs',
    put: (bytes) =>
      putVia(bytes, has, async (sha, s) => {
        const p = pathOf(sha)
        await mkdir(dirname(p), { recursive: true })
        const tmp = `${p}.${randomUUID()}.tmp`
        await writeFile(tmp, s)
        await rename(tmp, p)
      }),
    async get(sha256) {
      assertSha256(sha256)
      let s: Uint8Array
      try {
        s = await readFile(pathOf(sha256))
      } catch {
        return null
      }
      return decodeBlob(s, sha256)
    },
    has,
    async delete(sha256) {
      assertSha256(sha256)
      await rm(pathOf(sha256), { force: true })
    },
  }
}

export type S3ContentStoreConfig = {
  /** https://<account>.r2.cloudflarestorage.com, https://<ref>.storage.supabase.co/storage/v1/s3, http://minio:9000 */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** R2: auto; Supabase: the project's region (dashboard, S3 settings); MinIO: us-east-1. */
  region?: string
  /** Key prefix inside the bucket. */
  prefix?: string
  fetch?: typeof fetch
}

/**
 * Any S3-compatible store with path-style URLs (`<endpoint>/<bucket>/<key>`): Cloudflare R2,
 * Supabase Storage's S3 endpoint, MinIO, AWS S3. Objects are `application/gzip`, never public.
 * Content-Encoding is not set on purpose: fetch() would decompress on read.
 */
export function s3ContentStore(cfg: S3ContentStoreConfig): ContentStore {
  const client = new AwsClient({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    service: 's3',
    region: cfg.region ?? 'auto',
  })
  const doFetch = cfg.fetch ?? fetch
  const sign = async (url: string, init: RequestInit = {}) => doFetch(await client.sign(url, init))
  const base = `${cfg.endpoint.replace(/\/$/, '')}/${cfg.bucket}`
  const urlOf = (sha: string) => `${base}/${blobKey(sha, cfg.prefix ?? 'blobs')}`
  const fail = (op: string, status: number) =>
    new BlobError('blob_store_failed', `s3 ${op} answered ${status}`)
  const has = async (sha: string) => {
    const res = await sign(urlOf(sha), { method: 'HEAD' })
    if (res.status === 404) return false
    if (!res.ok) throw fail('head', res.status)
    return true
  }
  return {
    kind: 's3',
    put: (bytes) =>
      putVia(bytes, has, async (sha, s) => {
        const res = await sign(urlOf(sha), {
          method: 'PUT',
          body: s.slice(),
          headers: {
            'content-type': 'application/gzip',
            'x-amz-meta-sha256': sha,
            'cache-control': 'private, max-age=31536000, immutable',
          },
        })
        if (!res.ok) throw fail('put', res.status)
      }),
    async get(sha256) {
      const res = await sign(urlOf(sha256))
      if (res.status === 404) return null
      if (!res.ok) throw fail('get', res.status)
      return decodeBlob(new Uint8Array(await res.arrayBuffer()), sha256)
    },
    has,
    async delete(sha256) {
      const res = await sign(urlOf(sha256), { method: 'DELETE' })
      if (!res.ok && res.status !== 404) throw fail('delete', res.status)
    },
  }
}
