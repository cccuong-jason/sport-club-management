import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, normalize, sep } from 'node:path'
import { AwsClient } from 'aws4fetch'
import { DomainError } from '../domain/context'

/** Where uploaded files live. Keys are opaque, generated server-side. */
export interface Storage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>
  delete(key: string): Promise<void>
  /** Public URL for a key, or a same-origin path served by the app. */
  url(key: string): string
}

export const IMAGE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const
export type ImageType = keyof typeof IMAGE_TYPES

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024

/** Detects the real type from magic bytes. The filename and the browser's claim are ignored. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  const b = bytes
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (
    b.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)
  ) {
    return 'image/png'
  }
  if (
    b.length >= 12 &&
    String.fromCharCode(...b.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...b.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

/** Validates an uploaded image and returns a fresh key for it. */
export function prepareImageUpload(prefix: string, bytes: Uint8Array) {
  if (bytes.length === 0) throw new DomainError('validation_failed', 'Empty file')
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new DomainError('validation_failed', 'Image is larger than 2 MB')
  }
  const type = sniffImageType(bytes)
  if (!type) throw new DomainError('validation_failed', 'Only JPEG, PNG or WebP images')
  if (!/^[a-z0-9/-]+$/.test(prefix)) throw new Error('Invalid storage prefix')
  return { key: `${prefix}/${randomUUID()}.${IMAGE_TYPES[type]}`, contentType: type }
}

/** Content types of non-image files kept in storage (crawler snapshots). */
export const DOCUMENT_TYPES = {
  'text/html': 'html',
  'application/json': 'json',
  'text/plain': 'txt',
} as const

const KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.(jpg|png|webp|html|json|txt)$/

function assertKey(key: string) {
  if (!KEY.test(key)) throw new DomainError('not_found', 'File not found')
}

/** Local disk, for development and tests. Files are served by the web app at `${publicPath}/<key>`. */
export function localStorage(root: string, publicPath = '/files'): Storage {
  const pathOf = (key: string) => {
    assertKey(key)
    const p = normalize(join(root, key))
    if (!p.startsWith(normalize(root) + sep)) throw new DomainError('not_found', 'File not found')
    return p
  }
  return {
    async put(key, bytes) {
      const p = pathOf(key)
      await mkdir(dirname(p), { recursive: true })
      await writeFile(p, bytes)
    },
    async get(key) {
      const p = pathOf(key)
      try {
        const bytes = await readFile(p)
        const ext = key.split('.').pop()
        const contentType =
          Object.entries({ ...IMAGE_TYPES, ...DOCUMENT_TYPES }).find(([, e]) => e === ext)?.[0] ??
          'application/octet-stream'
        return { bytes, contentType }
      } catch {
        return null
      }
    },
    async delete(key) {
      await rm(pathOf(key), { force: true })
    },
    url: (key) => `${publicPath}/${key}`,
  }
}

/** Cloudflare R2 (or any S3-compatible store) through signed fetch. */
export function s3Storage(cfg: {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  publicBaseUrl: string
  region?: string
}): Storage {
  const client = new AwsClient({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    service: 's3',
    region: cfg.region ?? 'auto',
  })
  const objectUrl = (key: string) => {
    assertKey(key)
    return `${cfg.endpoint.replace(/\/$/, '')}/${cfg.bucket}/${key}`
  }
  return {
    async put(key, bytes, contentType) {
      const res = await client.fetch(objectUrl(key), {
        method: 'PUT',
        body: bytes.slice(),
        headers: {
          'content-type': contentType,
          'cache-control': 'public, max-age=31536000, immutable',
        },
      })
      if (!res.ok) throw new Error(`Storage put failed: ${res.status}`)
    },
    async get(key) {
      const res = await client.fetch(objectUrl(key))
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`Storage get failed: ${res.status}`)
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      }
    },
    async delete(key) {
      const res = await client.fetch(objectUrl(key), { method: 'DELETE' })
      if (!res.ok && res.status !== 404) throw new Error(`Storage delete failed: ${res.status}`)
    },
    url: (key) => `${cfg.publicBaseUrl.replace(/\/$/, '')}/${key}`,
  }
}

/**
 * The uploads for a service beside the web app: R2, or the directory named by LOCAL_UPLOADS_DIR.
 * Null without either. A disk of its own would hide the pictures from the web app, and "deleting"
 * there would leave the real file where it is.
 */
export function sharedStorageFromEnv(env: NodeJS.ProcessEnv): Storage | null {
  return r2FromEnv(env) ?? (env.LOCAL_UPLOADS_DIR ? localStorage(env.LOCAL_UPLOADS_DIR) : null)
}

/** R2 when its env vars are set, otherwise local disk under `localRoot`. */
export function storageFromEnv(env: NodeJS.ProcessEnv, localRoot: string): Storage {
  return r2FromEnv(env) ?? localStorage(localRoot)
}

function r2FromEnv(env: NodeJS.ProcessEnv): Storage | null {
  const { R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_URL } = env
  if (R2_ENDPOINT && R2_BUCKET && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_PUBLIC_URL) {
    return s3Storage({
      endpoint: R2_ENDPOINT,
      bucket: R2_BUCKET,
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
      publicBaseUrl: R2_PUBLIC_URL,
    })
  }
  return null
}
