import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { CrawlError } from '../errors'
import type { FetchLike } from '../http'

/*
 * Local files for dataset sources (ADR 0036): whole-file downloads that stream to disk with
 * a running checksum, atomic JSON state files, and a lock file so two worker processes on one
 * disk never download the same thing at once. The cache directory is untrusted input: only
 * names we build ourselves are used in it, and JSON read back is validated by the caller.
 */

export type DownloadResult = {
  /** Final URL after redirects (Geofabrik's "-latest" redirects to the dated file). */
  url: string
  bytes: number
  md5: string
  sha256: string
  lastModified: string | null
}

/** Only these characters reach the file system; everything else becomes "-". */
export function safeFileName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 120)
  return cleaned || 'file'
}

/** Maps a response status to a crawl error code (retryable or not), like Http does. */
export function statusError(status: number): CrawlError | null {
  if (status === 429 || status === 503 || status === 504)
    return new CrawlError('upstream_busy', true)
  if (status >= 500) return new CrawlError('upstream_error', true)
  if (status === 401 || status === 403) return new CrawlError('upstream_denied', false)
  if (status === 404 || status === 410) return new CrawlError('not_found', false)
  if (status >= 400) return new CrawlError('upstream_rejected', false)
  return null
}

/**
 * GETs a whole file into `target` (via `target.part`, renamed when complete), hashing as it
 * goes. Fails with `too_large` past `maxBytes` and leaves no partial file behind.
 */
export async function downloadFile(
  fetchFn: FetchLike,
  url: string,
  target: string,
  opts: { userAgent: string; maxBytes: number; timeoutMs: number },
): Promise<DownloadResult> {
  let res: Response
  try {
    res = await fetchFn(url, {
      headers: { 'user-agent': opts.userAgent },
      redirect: 'follow',
      signal: AbortSignal.timeout(opts.timeoutMs),
    })
  } catch (e) {
    const name = (e as Error)?.name
    throw new CrawlError(
      name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error',
      true,
    )
  }
  const err = statusError(res.status)
  if (err) {
    await res.body?.cancel()
    throw err
  }
  const declared = Number(res.headers.get('content-length') ?? 'NaN')
  if (Number.isFinite(declared) && declared > opts.maxBytes) {
    await res.body?.cancel()
    throw new CrawlError('too_large', false)
  }
  await mkdir(dirname(target), { recursive: true })
  const part = `${target}.part`
  const md5 = createHash('md5')
  const sha = createHash('sha256')
  const out = createWriteStream(part)
  let bytes = 0
  try {
    if (res.body) {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > opts.maxBytes) {
          await reader.cancel()
          throw new CrawlError('too_large', false)
        }
        md5.update(value)
        sha.update(value)
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
      }
    }
    await new Promise<void>((resolve, reject) =>
      out.end((e?: Error | null) => (e ? reject(e) : resolve())),
    )
  } catch (e) {
    // The stream opens its file asynchronously: wait until it is closed, or the file could
    // appear after it was removed.
    await new Promise<void>((resolve) => {
      if (out.closed) return resolve()
      out.once('close', () => resolve())
      out.destroy()
    })
    await rm(part, { force: true })
    if (e instanceof CrawlError) throw e
    const name = (e as Error)?.name
    throw new CrawlError(
      name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error',
      true,
    )
  }
  await rename(part, target)
  return {
    url: res.url || url,
    bytes,
    md5: md5.digest('hex'),
    sha256: sha.digest('hex'),
    lastModified: res.headers.get('last-modified'),
  }
}

/** md5 of a file on disk (to trust a cached file again after a restart). */
export async function md5File(path: string): Promise<string> {
  const h = createHash('md5')
  const fh = await open(path, 'r')
  try {
    for await (const chunk of fh.createReadStream()) h.update(chunk as Uint8Array)
  } finally {
    await fh.close().catch(() => {})
  }
  return h.digest('hex')
}

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Reads a JSON state file; null when missing or unreadable (a broken cache starts over). */
export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

/** Writes JSON atomically (temp file, then rename): a crash never leaves half a file. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(value))
  await rename(tmp, path)
}

/** Bytes from the cache; null when missing. */
export async function readBytes(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path))
  } catch {
    return null
  }
}

/** Writes bytes atomically (temp file, then rename). */
export async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, bytes)
  await rename(tmp, path)
}

/**
 * A lock file for work that must not run twice on one disk (a download, a parse). A lock older
 * than `staleMs` belonged to a process that died and is taken over. Returns a release
 * function, or null when another process holds the lock.
 */
export async function tryLock(
  dir: string,
  name: string,
  now: () => Date,
  staleMs: number,
): Promise<(() => Promise<void>) | null> {
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${safeFileName(name)}.lock`)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await open(path, 'wx')
      await fh.writeFile(String(now().getTime()))
      await fh.close()
      return () => rm(path, { force: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const since = Number(await readFile(path, 'utf8').catch(() => '0'))
      if (Number.isFinite(since) && now().getTime() - since < staleMs) return null
      await rm(path, { force: true })
    }
  }
  return null
}
