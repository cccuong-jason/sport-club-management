import { fsContentStore, s3ContentStore, type ContentStore } from './store'

/*
 * Which content store the worker uses (ADR 0034):
 *   CRAWL_BLOB_STORE=s3   CRAWL_S3_ENDPOINT, CRAWL_S3_BUCKET, CRAWL_S3_ACCESS_KEY_ID,
 *                         CRAWL_S3_SECRET_ACCESS_KEY, CRAWL_S3_REGION (default auto),
 *                         CRAWL_S3_PREFIX (default crawl). The older CRAWL_R2_* names work too.
 *   CRAWL_BLOB_STORE=fs   CRAWL_STORAGE_DIR (development; the default when nothing is set)
 *   CRAWL_BLOB_STORE=postgres   bytes in blob_objects (tests and tiny setups only)
 * Unset: s3 when the S3 (or R2) variables are complete, else fs.
 */

export type BlobStoreKind = 'fs' | 's3' | 'postgres'

export class BlobStoreConfigError extends Error {
  constructor(
    readonly code: 'blob_store_not_configured' | 'blob_store_unknown',
    readonly missing: string[],
  ) {
    super(`${code}${missing.length ? `: ${missing.join(', ')}` : ''}`)
    this.name = 'BlobStoreConfigError'
  }
}

type Env = Record<string, string | undefined>

const pick = (env: Env, name: string) => env[`CRAWL_S3_${name}`] || env[`CRAWL_R2_${name}`] || ''

export type BlobStoreChoice =
  | { kind: 'fs'; dir: string }
  | { kind: 'postgres' }
  | {
      kind: 's3'
      endpoint: string
      bucket: string
      accessKeyId: string
      secretAccessKey: string
      region: string
      prefix: string
    }

/** Reads the choice from env. Missing S3 settings name the variables, never their values. */
export function blobStoreChoice(env: Env, defaultDir: string): BlobStoreChoice {
  const wanted = (env.CRAWL_BLOB_STORE ?? '').trim()
  const s3 = {
    endpoint: pick(env, 'ENDPOINT'),
    bucket: pick(env, 'BUCKET'),
    accessKeyId: pick(env, 'ACCESS_KEY_ID'),
    secretAccessKey: pick(env, 'SECRET_ACCESS_KEY'),
  }
  const missing = Object.entries({
    CRAWL_S3_ENDPOINT: s3.endpoint,
    CRAWL_S3_BUCKET: s3.bucket,
    CRAWL_S3_ACCESS_KEY_ID: s3.accessKeyId,
    CRAWL_S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
  })
    .filter(([, v]) => !v)
    .map(([k]) => k)
  const kind = wanted || (missing.length === 0 ? 's3' : 'fs')
  if (kind === 'fs') return { kind, dir: env.CRAWL_STORAGE_DIR || defaultDir }
  if (kind === 'postgres') return { kind }
  if (kind !== 's3') throw new BlobStoreConfigError('blob_store_unknown', [])
  if (missing.length) throw new BlobStoreConfigError('blob_store_not_configured', missing)
  return {
    kind,
    ...s3,
    region: env.CRAWL_S3_REGION || 'auto',
    prefix: env.CRAWL_S3_PREFIX || 'crawl',
  }
}

/** Builds the fs or s3 store; `postgres` needs a database and is built by the caller. */
export function contentStoreFor(
  choice: Exclude<BlobStoreChoice, { kind: 'postgres' }>,
  opts: { fetch?: typeof fetch } = {},
): ContentStore {
  if (choice.kind === 'fs') return fsContentStore(choice.dir)
  return s3ContentStore({ ...choice, fetch: opts.fetch })
}

/** What is configured, for the startup log: booleans and names, no values. */
export function describeBlobStore(choice: BlobStoreChoice): Record<string, string | boolean> {
  if (choice.kind === 's3') {
    return {
      kind: 's3',
      region: choice.region,
      prefix: choice.prefix,
      bucket: Boolean(choice.bucket),
    }
  }
  return { kind: choice.kind }
}
