import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assertSha256,
  BlobError,
  blobKey,
  blobSha256,
  decodeBlob,
  encodeBlob,
  MAX_BLOB_BYTES,
} from '../src/blobs/domain'
import {
  blobStoreChoice,
  BlobStoreConfigError,
  contentStoreFor,
  describeBlobStore,
} from '../src/blobs/env'
import {
  fsContentStore,
  memoryContentStore,
  s3ContentStore,
  type ContentStore,
} from '../src/blobs/store'

const SECRET = 'not-a-real-secret-value'
const bytes = (s: string) => new TextEncoder().encode(s)
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

describe('blob names and encoding', () => {
  it('names bytes by sha256 of the raw bytes', () => {
    expect(blobSha256(new Uint8Array())).toBe(EMPTY_SHA)
    expect(blobSha256(bytes('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('accepts only 64 lowercase hex digits as a name', () => {
    expect(() => assertSha256(EMPTY_SHA)).not.toThrow()
    for (const bad of ['', EMPTY_SHA.toUpperCase(), EMPTY_SHA.slice(1), `${EMPTY_SHA}0`, '../x']) {
      expect(() => assertSha256(bad)).toThrow(BlobError)
    }
  })

  it('fans keys out by the first two byte pairs; prefixes are plain path segments', () => {
    expect(blobKey(EMPTY_SHA)).toBe(`blobs/sha256/e3/b0/${EMPTY_SHA}.gz`)
    expect(blobKey(EMPTY_SHA, 'crawl/raw-1')).toBe(`crawl/raw-1/sha256/e3/b0/${EMPTY_SHA}.gz`)
    for (const p of ['', '/crawl', 'crawl/', 'Crawl', 'a/../b', 'a b']) {
      expect(() => blobKey(EMPTY_SHA, p)).toThrow(/blob_invalid_name/)
    }
    expect(() => blobKey('nope')).toThrow(/blob_invalid_name/)
  })

  it('round-trips any bytes through gzip and checks the name (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 4096 }), async (raw) => {
        const { sha256, stored } = await encodeBlob(raw)
        expect(sha256).toBe(blobSha256(raw))
        expect(await decodeBlob(stored, sha256)).toEqual(raw)
      }),
      { numRuns: 100 },
    )
  })

  it('compresses text', async () => {
    const page = bytes('<p>Seven-a-side pitch</p>'.repeat(500))
    const { stored } = await encodeBlob(page)
    expect(stored.byteLength).toBeLessThan(page.byteLength / 10)
  })

  it('refuses blobs over the cap, and accepts the cap itself', async () => {
    await expect(encodeBlob(new Uint8Array(MAX_BLOB_BYTES + 1))).rejects.toMatchObject({
      code: 'blob_too_large',
    })
    const atCap = await encodeBlob(new Uint8Array(MAX_BLOB_BYTES))
    expect(await decodeBlob(atCap.stored, atCap.sha256)).toHaveLength(MAX_BLOB_BYTES)
  })

  it('a swapped, truncated or non-gzip object is blob_corrupt, never wrong data', async () => {
    const a = await encodeBlob(bytes('a'))
    const b = await encodeBlob(bytes('b'))
    await expect(decodeBlob(b.stored, a.sha256)).rejects.toMatchObject({ code: 'blob_corrupt' })
    await expect(decodeBlob(a.stored.slice(0, 5), a.sha256)).rejects.toMatchObject({
      code: 'blob_corrupt',
    })
    await expect(decodeBlob(bytes('plain'), a.sha256)).rejects.toMatchObject({
      code: 'blob_corrupt',
    })
  })

  it('a gzip bomb stops at the cap instead of filling memory', async () => {
    const bomb = new Uint8Array(gzipSync(new Uint8Array(MAX_BLOB_BYTES + 1024)))
    await expect(decodeBlob(bomb, EMPTY_SHA)).rejects.toMatchObject({ code: 'blob_corrupt' })
  })
})

/** The contract every store keeps. */
function storeContract(name: string, make: () => Promise<ContentStore> | ContentStore) {
  describe(`${name} content store`, () => {
    it('put names the bytes, is idempotent, and get returns them', async () => {
      const s = await make()
      const raw = bytes(`document ${name}`)
      const first = await s.put(raw)
      expect(first).toMatchObject({
        sha256: blobSha256(raw),
        byteSize: raw.byteLength,
        created: true,
      })
      expect(first.storedSize).toBeGreaterThan(0)
      const again = await s.put(raw)
      expect(again).toMatchObject({ sha256: first.sha256, created: false })
      expect(await s.has(first.sha256)).toBe(true)
      expect(await s.get(first.sha256)).toEqual(raw)
    })

    it('missing blobs are null / false; delete is idempotent', async () => {
      const s = await make()
      const { sha256 } = await s.put(bytes('to delete'))
      await s.delete(sha256)
      await s.delete(sha256)
      expect(await s.has(sha256)).toBe(false)
      expect(await s.get(sha256)).toBeNull()
      expect(await s.get(EMPTY_SHA)).toBeNull()
    })

    it('stores the empty document', async () => {
      const s = await make()
      expect((await s.put(new Uint8Array())).sha256).toBe(EMPTY_SHA)
      expect(await s.get(EMPTY_SHA)).toEqual(new Uint8Array())
    })

    it('refuses names that are not a sha256', async () => {
      const s = await make()
      await expect(s.get('../../etc/passwd')).rejects.toMatchObject({ code: 'blob_invalid_name' })
      await expect(s.has('x')).rejects.toMatchObject({ code: 'blob_invalid_name' })
      await expect(s.delete('x')).rejects.toMatchObject({ code: 'blob_invalid_name' })
    })
  })
}

storeContract('memory', () => memoryContentStore())

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'scm-blobs-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})
storeContract('fs', () => fsContentStore(join(dir, String(Math.random()).slice(2))))

/** A tiny S3 server: path-style objects in a map; records requests. */
function fakeS3(opts: { failWith?: number; failOn?: string } = {}) {
  const objects = new Map<string, { body: Uint8Array; headers: Record<string, string> }>()
  const requests: { method: string; url: string; headers: Headers }[] = []
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(input, init)
    const method = req.method
    requests.push({ method, url: req.url, headers: req.headers })
    if (opts.failWith && (!opts.failOn || opts.failOn === method)) {
      return new Response('nope', { status: opts.failWith })
    }
    const path = new URL(req.url).pathname
    const o = objects.get(path)
    if (method === 'PUT') {
      const headers: Record<string, string> = {}
      req.headers.forEach((v, k) => (headers[k] = v))
      objects.set(path, { body: new Uint8Array(await req.arrayBuffer()), headers })
      return new Response(null, { status: 200 })
    }
    if (method === 'DELETE') {
      objects.delete(path)
      return new Response(null, { status: 204 })
    }
    if (!o) return new Response(null, { status: 404 })
    return new Response(method === 'HEAD' ? null : o.body.slice(), { status: 200 })
  }
  return { fetch: f as typeof fetch, objects, requests }
}

const s3cfg = (f: typeof fetch) => ({
  endpoint: 'https://ref.storage.supabase.co/storage/v1/s3/',
  bucket: 'crawl',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: SECRET,
  region: 'ap-southeast-1',
  prefix: 'raw',
  fetch: f,
})

storeContract('s3', () => s3ContentStore(s3cfg(fakeS3().fetch)))

describe('s3 content store', () => {
  it('signs path-style requests and stores gzip with the sha in metadata, never public', async () => {
    const srv = fakeS3()
    const s = s3ContentStore(s3cfg(srv.fetch))
    const { sha256 } = await s.put(bytes('page'))
    const put = srv.requests.find((r) => r.method === 'PUT')!
    expect(put.url).toBe(
      `https://ref.storage.supabase.co/storage/v1/s3/crawl/raw/sha256/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.gz`,
    )
    expect(put.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-southeast-1\/s3\/aws4_request/,
    )
    expect(put.headers.get('authorization')).not.toContain(SECRET)
    const stored = [...srv.objects.values()][0]!
    expect(stored.headers['content-type']).toBe('application/gzip')
    expect(stored.headers['x-amz-meta-sha256']).toBe(sha256)
    expect(stored.headers['content-encoding']).toBeUndefined()
    expect(stored.headers['x-amz-acl']).toBeUndefined()
  })

  it('a second put of the same bytes only asks (HEAD), it does not upload again', async () => {
    const srv = fakeS3()
    const s = s3ContentStore(s3cfg(srv.fetch))
    await s.put(bytes('same'))
    await s.put(bytes('same'))
    expect(srv.requests.map((r) => r.method)).toEqual(['HEAD', 'PUT', 'HEAD'])
  })

  it('region defaults to auto and prefix to blobs', async () => {
    const srv = fakeS3()
    const s = s3ContentStore({ ...s3cfg(srv.fetch), region: undefined, prefix: undefined })
    await s.has(EMPTY_SHA)
    expect(srv.requests[0]!.url).toContain(`/crawl/blobs/sha256/`)
    expect(srv.requests[0]!.headers.get('authorization')).toContain('/auto/s3/')
  })

  it.each(['HEAD', 'PUT', 'GET', 'DELETE'])(
    'a failing %s is blob_store_failed with the status, never a secret',
    async (method) => {
      const srv = fakeS3({ failWith: 503, failOn: method })
      const s = s3ContentStore(s3cfg(srv.fetch))
      const op =
        method === 'PUT' || method === 'HEAD'
          ? s.put(bytes('x'))
          : method === 'GET'
            ? s.get(EMPTY_SHA)
            : s.delete(EMPTY_SHA)
      const err = await op.then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toBeInstanceOf(BlobError)
      expect(err).toMatchObject({ code: 'blob_store_failed' })
      expect(String(err)).toContain('503')
      expect(String(err)).not.toContain(SECRET)
    },
  )

  it('a corrupted object reads as blob_corrupt', async () => {
    const srv = fakeS3()
    const s = s3ContentStore(s3cfg(srv.fetch))
    const { sha256 } = await s.put(bytes('original'))
    const [path] = [...srv.objects.keys()]
    srv.objects.set(path!, { body: (await encodeBlob(bytes('other'))).stored, headers: {} })
    await expect(s.get(sha256)).rejects.toMatchObject({ code: 'blob_corrupt' })
  })
})

describe('fs content store', () => {
  it('writes the gzip form under the fan-out path, and a corrupt file reads as blob_corrupt', async () => {
    const root = join(dir, 'fs-layout')
    const s = fsContentStore(root)
    const { sha256 } = await s.put(bytes('on disk'))
    const path = join(root, blobKey(sha256))
    expect(await decodeBlob(new Uint8Array(await readFile(path)), sha256)).toEqual(bytes('on disk'))
    await writeFile(path, 'garbage')
    await expect(s.get(sha256)).rejects.toMatchObject({ code: 'blob_corrupt' })
  })
})

describe('memory content store', () => {
  it('exposes its gzip objects and size for tests', async () => {
    const s = memoryContentStore()
    await s.put(bytes('a'))
    await s.put(bytes('a'))
    await s.put(bytes('b'))
    expect(s.size()).toBe(2)
    expect(s.kind).toBe('memory')
  })
})

describe('blob store choice from env', () => {
  const s3 = {
    CRAWL_S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
    CRAWL_S3_BUCKET: 'crawl',
    CRAWL_S3_ACCESS_KEY_ID: SECRET,
    CRAWL_S3_SECRET_ACCESS_KEY: SECRET,
  }

  it('defaults to disk, at CRAWL_STORAGE_DIR or the given directory', () => {
    expect(blobStoreChoice({}, '/repo/.data/crawl')).toEqual({
      kind: 'fs',
      dir: '/repo/.data/crawl',
    })
    expect(blobStoreChoice({ CRAWL_STORAGE_DIR: '/x' }, '/d')).toEqual({ kind: 'fs', dir: '/x' })
    expect(blobStoreChoice({ ...s3, CRAWL_BLOB_STORE: 'fs' }, '/d')).toEqual({
      kind: 'fs',
      dir: '/d',
    })
  })

  it('picks s3 when the set is complete; CRAWL_S3_* wins over CRAWL_R2_*', () => {
    expect(blobStoreChoice(s3, '/d')).toEqual({
      kind: 's3',
      endpoint: s3.CRAWL_S3_ENDPOINT,
      bucket: 'crawl',
      accessKeyId: SECRET,
      secretAccessKey: SECRET,
      region: 'auto',
      prefix: 'crawl',
    })
    expect(
      blobStoreChoice(
        { ...s3, CRAWL_R2_BUCKET: 'old', CRAWL_S3_PREFIX: 'raw', CRAWL_S3_REGION: 'r' },
        '/d',
      ),
    ).toMatchObject({ bucket: 'crawl', prefix: 'raw', region: 'r' })
  })

  it('an incomplete set without CRAWL_BLOB_STORE stays on disk', () => {
    expect(blobStoreChoice({ CRAWL_S3_BUCKET: 'crawl' }, '/d')).toMatchObject({ kind: 'fs' })
  })

  it('s3 asked for with missing variables names them, never values', () => {
    const e = { CRAWL_BLOB_STORE: 's3', CRAWL_S3_SECRET_ACCESS_KEY: SECRET }
    try {
      blobStoreChoice(e, '/d')
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(BlobStoreConfigError)
      expect(err).toMatchObject({
        code: 'blob_store_not_configured',
        missing: ['CRAWL_S3_ENDPOINT', 'CRAWL_S3_BUCKET', 'CRAWL_S3_ACCESS_KEY_ID'],
      })
      expect(String(err)).not.toContain(SECRET)
    }
  })

  it('postgres is explicit; anything else is blob_store_unknown', () => {
    expect(blobStoreChoice({ CRAWL_BLOB_STORE: ' postgres ' }, '/d')).toEqual({ kind: 'postgres' })
    expect(() => blobStoreChoice({ CRAWL_BLOB_STORE: 'gcs' }, '/d')).toThrow(
      expect.objectContaining({ code: 'blob_store_unknown', missing: [] }),
    )
    expect(String(new BlobStoreConfigError('blob_store_unknown', []))).toBe(
      'BlobStoreConfigError: blob_store_unknown',
    )
  })

  it('builds the chosen store and describes it without values', () => {
    expect(contentStoreFor({ kind: 'fs', dir }).kind).toBe('fs')
    const choice = blobStoreChoice(s3, '/d')
    if (choice.kind !== 's3') throw new Error('expected s3')
    expect(contentStoreFor(choice, { fetch: fakeS3().fetch }).kind).toBe('s3')
    expect(describeBlobStore(choice)).toEqual({
      kind: 's3',
      region: 'auto',
      prefix: 'crawl',
      bucket: true,
    })
    expect(JSON.stringify(describeBlobStore(choice))).not.toContain(SECRET)
    expect(describeBlobStore({ kind: 'postgres' })).toEqual({ kind: 'postgres' })
    expect(describeBlobStore({ kind: 'fs', dir: '/secret/path' })).toEqual({ kind: 'fs' })
  })

  it('Cloudflare R2 as the self-host runbook sets it up (ADR 0049): path-style, region auto', async () => {
    const env = {
      CRAWL_S3_ENDPOINT: 'https://0123456789abcdef.r2.cloudflarestorage.com',
      CRAWL_S3_BUCKET: 'scm-crawl',
      CRAWL_S3_ACCESS_KEY_ID: 'r2-key-id',
      CRAWL_S3_SECRET_ACCESS_KEY: SECRET,
      CRAWL_S3_REGION: 'auto',
    }
    const choice = blobStoreChoice(env, '/d')
    if (choice.kind !== 's3') throw new Error('expected s3')
    const srv = fakeS3()
    const store = contentStoreFor(choice, { fetch: srv.fetch })
    const { sha256 } = await store.put(bytes('r2 page'))
    const put = srv.requests.find((r) => r.method === 'PUT')!
    expect(put.url).toBe(
      `https://0123456789abcdef.r2.cloudflarestorage.com/scm-crawl/crawl/sha256/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.gz`,
    )
    expect(put.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=r2-key-id\/\d{8}\/auto\/s3\/aws4_request/,
    )
    expect(await store.get(sha256)).toEqual(bytes('r2 page'))
    // Without the R2 variables the worker stays on local disk.
    expect(blobStoreChoice({ CRAWL_STORAGE_DIR: '/var/lib/scm/data/crawl' }, '/d')).toEqual({
      kind: 'fs',
      dir: '/var/lib/scm/data/crawl',
    })
  })
})
