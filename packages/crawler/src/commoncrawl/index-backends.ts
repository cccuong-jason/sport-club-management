import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { gunzipSync } from 'node:zlib'
import { CrawlError } from '../errors'
import type { FetchLike, Http, HttpRequest, HttpResponse } from '../http'
import { downloadFile, exists, readJson, safeFileName, tryLock, writeJson } from '../datasets/files'
import {
  cdxRecord,
  judgeRecord,
  parseCdxLine,
  surtHost,
  urlkeyInHost,
  type CdxRecord,
  type UrlFilter,
} from './cdx'

/*
 * Reading Common Crawl's URL index (ADR 0036), two ways behind one interface:
 *
 *   zipnum   the index files themselves on data.commoncrawl.org: cluster.idx (one line per
 *            block of about 3 000 captures, sorted by SURT key, ~100 MB) downloaded once per
 *            crawl as a whole file, then each block of the wanted key range read by byte
 *            range and gunzipped here. Works where the index server refuses us (it does from
 *            our development host) and costs the index server nothing.
 *   cdx_api  the CDX server (index.commoncrawl.org): pages of a query, filtered here.
 *
 * Both are read one request at a time through the run's Http (per-host spacing of at least
 * one second, the run's page budget is not charged for index reads). Common Crawl answers
 * "503 Slow Down" when S3 is under pressure, to everyone; their guidance is to retry no more
 * than once per second, so politeGet() retries with a growing pause and gives up after a few
 * tries (the scan keeps its cursor and the next run goes on).
 */

export type IndexTarget = { kind: 'tld'; tld: string } | { kind: 'host'; host: string }

export const targetKey = (t: IndexTarget) => (t.kind === 'tld' ? `tld-${t.tld}` : `host-${t.host}`)

export type CcIo = {
  http: Http
  /** For whole-file downloads (cluster.idx), outside the 5 MB response cap of Http. */
  fetch: FetchLike
  userAgent: string
  cacheDir: string
  now: () => Date
  sleep: (ms: number) => Promise<void>
}

export const RETRY_POLICY = { retries: 4, baseDelayMs: 2_000, maxDelayMs: 30_000 } as const

/** A GET that waits and retries on `upstream_busy` (429/503/504); other errors pass through. */
export async function politeGet(
  io: Pick<CcIo, 'http' | 'sleep'>,
  url: string,
  req: HttpRequest,
  policy: { retries: number; baseDelayMs: number; maxDelayMs: number } = RETRY_POLICY,
): Promise<HttpResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      // A retry is the same page: only the first attempt is charged to the budget.
      return await io.http(url, attempt === 0 ? req : { ...req, countsAsPage: false })
    } catch (e) {
      if (!(e instanceof CrawlError) || e.code !== 'upstream_busy' || attempt >= policy.retries)
        throw e
      await io.sleep(Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt))
    }
  }
}

export interface CcIndex {
  readonly kind: 'zipnum' | 'cdx_api'
  /** Crawl ids, newest first. */
  crawls(io: CcIo): Promise<string[]>
  /** How many pages a target has in a crawl (0: nothing, or no index for that crawl). */
  pageCount(io: CcIo, crawl: string, target: IndexTarget): Promise<number>
  page(io: CcIo, crawl: string, target: IndexTarget, n: number): Promise<CdxRecord[]>
}

const CRAWL_ID = /CC-MAIN-\d{4}-\d{2}/g
const CRAWL_LIST_TTL_MS = 24 * 3_600_000

async function cachedCrawls(io: CcIo, name: string, load: () => Promise<string[]>) {
  const path = join(io.cacheDir, 'commoncrawl', `${name}.json`)
  const cached = (await readJson(path)) as { at?: string; ids?: unknown } | null
  if (
    cached?.at &&
    Array.isArray(cached.ids) &&
    io.now().getTime() - Date.parse(cached.at) < CRAWL_LIST_TTL_MS
  ) {
    return cached.ids.filter((v): v is string => typeof v === 'string')
  }
  const ids = [...new Set(await load())].sort().reverse()
  await writeJson(path, { at: io.now().toISOString(), ids })
  return ids
}

const recordFilter = (t: IndexTarget) => (r: CdxRecord) =>
  t.kind === 'tld' ? r.urlkey.startsWith(`${t.tld},`) : urlkeyInHost(r.urlkey, surtHost(t.host))

type Block = { file: string; offset: number; length: number }

/** Index files on data.commoncrawl.org. */
export function zipnumIndex(baseUrl = 'https://data.commoncrawl.org'): CcIndex {
  const base = baseUrl.replace(/\/+$/, '')
  const idxUrl = (crawl: string) => `${base}/cc-index/collections/${crawl}/indexes/cluster.idx`
  const dirOf = (io: CcIo, crawl: string) => join(io.cacheDir, 'commoncrawl', safeFileName(crawl))

  /** cluster.idx on disk (a whole-file download, retried politely), or null when the crawl has none. */
  async function clusterIdx(io: CcIo, crawl: string): Promise<string | null> {
    const dir = dirOf(io, crawl)
    const path = join(dir, 'cluster.idx')
    if (await exists(path)) return path
    const release = await tryLock(dir, 'cluster-idx', io.now, 3_600_000)
    if (!release) throw new CrawlError('index_busy', true)
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await downloadFile(io.fetch, idxUrl(crawl), path, {
            userAgent: io.userAgent,
            maxBytes: 512 * 1024 * 1024,
            timeoutMs: 30 * 60_000,
          })
          return path
        } catch (e) {
          if (e instanceof CrawlError && e.code === 'not_found') return null
          if (!(e instanceof CrawlError) || e.code !== 'upstream_busy' || attempt >= 20) throw e
          await io.sleep(Math.min(RETRY_POLICY.maxDelayMs, 1_000 * (attempt + 1)))
        }
      }
    } finally {
      await release()
    }
  }

  /** The blocks whose captures can fall under a key prefix (plus the block before the first). */
  async function blocks(io: CcIo, crawl: string, target: IndexTarget): Promise<Block[]> {
    const cache = join(dirOf(io, crawl), `blocks-${safeFileName(targetKey(target))}.json`)
    const cached = await readJson(cache)
    if (Array.isArray(cached)) return cached as Block[]
    const path = await clusterIdx(io, crawl)
    if (!path) return []
    const prefixes =
      target.kind === 'tld'
        ? [`${target.tld},`]
        : [`${surtHost(target.host)})`, `${surtHost(target.host)},`]
    const lo = prefixes[0]!
    const out: Block[] = []
    let previous: Block | null = null
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
    let past = false
    for await (const line of lines) {
      const [key = '', file = '', offset = '', length = ''] = line.split('\t')
      const block = { file, offset: Number(offset), length: Number(length) }
      if (prefixes.some((p) => key.startsWith(p))) {
        // The block before the first one starting in the range may hold its first captures.
        if (out.length === 0 && previous) out.push(previous)
        out.push(block)
      } else if (key > lo) {
        // Past the range. When no block starts in it, its captures (if any) sit in the
        // previous block; when the very first block is past it, there are none.
        if (out.length === 0 && previous) out.push(previous)
        past = true
        break
      }
      previous = block
    }
    lines.close()
    // The range sorts after every block's first key: only the last block can hold it.
    if (!past && out.length === 0 && previous) out.push(previous)
    const valid = out.filter(
      (b) => /^cdx-\d{5}\.gz$/.test(b.file) && Number.isSafeInteger(b.offset) && b.length > 0,
    )
    await writeJson(cache, valid)
    return valid
  }

  return {
    kind: 'zipnum',
    crawls: (io) =>
      cachedCrawls(io, 'crawls-zipnum', async () => {
        const res = await politeGet(io, `${base}/crawl-data/index.html`, {
          countsAsPage: false,
          headers: { accept: 'text/html' },
        })
        return res.text().match(CRAWL_ID) ?? []
      }),
    async pageCount(io, crawl, target) {
      return (await blocks(io, crawl, target)).length
    },
    async page(io, crawl, target, n) {
      const b = (await blocks(io, crawl, target))[n]
      if (!b) return []
      const res = await politeGet(io, `${base}/cc-index/collections/${crawl}/indexes/${b.file}`, {
        countsAsPage: false,
        headers: { range: `bytes=${b.offset}-${b.offset + b.length - 1}` },
        maxBytes: Math.max(b.length + 1024, 1024 * 1024),
      })
      if (res.status !== 206 && res.bytes.length !== b.length)
        throw new CrawlError('upstream_invalid', true)
      let text: string
      try {
        text = gunzipSync(res.bytes, { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8')
      } catch {
        throw new CrawlError('upstream_invalid', true)
      }
      const keep = recordFilter(target)
      return text
        .split('\n')
        .map(parseCdxLine)
        .filter((r): r is CdxRecord => r !== null && keep(r))
    },
  }
}

/** The CDX server (index.commoncrawl.org). */
export function cdxApiIndex(apiUrl = 'https://index.commoncrawl.org'): CcIndex {
  const base = apiUrl.replace(/\/+$/, '')
  const query = (t: IndexTarget) =>
    t.kind === 'tld'
      ? `url=${encodeURIComponent(`*.${t.tld}`)}`
      : `url=${encodeURIComponent(t.host)}&matchType=domain`
  const get = async (io: CcIo, url: string) => {
    try {
      return await politeGet(io, url, {
        countsAsPage: false,
        headers: { accept: 'application/json' },
      })
    } catch (e) {
      // The CDX server answers 404 when a query has no captures.
      if (e instanceof CrawlError && e.code === 'not_found') return null
      throw e
    }
  }
  return {
    kind: 'cdx_api',
    crawls: (io) =>
      cachedCrawls(io, 'crawls-cdx-api', async () => {
        const res = await get(io, `${base}/collinfo.json`)
        let list: unknown
        try {
          list = JSON.parse(res?.text() ?? '[]')
        } catch {
          throw new CrawlError('upstream_invalid', true)
        }
        return (Array.isArray(list) ? list : [])
          .map((c) => (c as { id?: unknown }).id)
          .filter((id): id is string => typeof id === 'string' && /^CC-MAIN-\d{4}-\d{2}$/.test(id))
      }),
    async pageCount(io, crawl, target) {
      const res = await get(
        io,
        `${base}/${crawl}-index?${query(target)}&output=json&showNumPages=true`,
      )
      if (!res) return 0
      try {
        const pages = Number((JSON.parse(res.text()) as { pages?: unknown }).pages)
        return Number.isSafeInteger(pages) && pages > 0 ? pages : 0
      } catch {
        throw new CrawlError('upstream_invalid', true)
      }
    },
    async page(io, crawl, target, n) {
      const res = await get(io, `${base}/${crawl}-index?${query(target)}&output=json&page=${n}`)
      if (!res) return []
      const keep = recordFilter(target)
      return res
        .text()
        .split('\n')
        .map((line) => {
          try {
            return line.trim() ? cdxRecord(JSON.parse(line) as Record<string, unknown>) : null
          } catch {
            return null
          }
        })
        .filter((r): r is CdxRecord => r !== null && keep(r))
    },
  }
}

// ---------------------------------------------------------------------------------------
// Resumable scans

export type ScanState = {
  crawl: string
  target: string
  backend: CcIndex['kind']
  pages: number
  next: number
  /** Captures read and kept so far. */
  read: number
  hits: CdxRecord[]
  updatedAt: string
}

export type ScanProgress = { pagesRead: number; busy: boolean; done: boolean; state: ScanState }

const scanPath = (io: CcIo, index: CcIndex, crawl: string, t: IndexTarget) =>
  join(
    io.cacheDir,
    'commoncrawl',
    safeFileName(crawl),
    `scan-${index.kind}-${safeFileName(targetKey(t))}.json`,
  )

export async function loadScan(io: CcIo, index: CcIndex, crawl: string, t: IndexTarget) {
  const s = (await readJson(scanPath(io, index, crawl, t))) as ScanState | null
  return s && Array.isArray(s.hits) && typeof s.next === 'number' ? s : null
}

/**
 * Reads up to `budget` more pages of a target, keeping the records the filter keeps, and saves
 * the cursor after every page. Stops early, keeping the cursor, when Common Crawl stays busy.
 */
export async function advanceScan(
  io: CcIo,
  index: CcIndex,
  crawl: string,
  target: IndexTarget,
  budget: number,
  filter: UrlFilter,
): Promise<ScanProgress> {
  let state: ScanState = (await loadScan(io, index, crawl, target)) ?? {
    crawl,
    target: targetKey(target),
    backend: index.kind,
    pages: -1,
    next: 0,
    read: 0,
    hits: [],
    updatedAt: io.now().toISOString(),
  }
  let pagesRead = 0
  let busy = false
  try {
    if (state.pages < 0 && budget > 0) {
      state = { ...state, pages: await index.pageCount(io, crawl, target) }
      await writeJson(scanPath(io, index, crawl, target), state)
    }
    while (state.pages >= 0 && state.next < state.pages && pagesRead < budget) {
      const records = await index.page(io, crawl, target, state.next)
      pagesRead++
      const kept = records.filter((r) => judgeRecord(r, filter) === 'keep')
      state = {
        ...state,
        next: state.next + 1,
        read: state.read + records.length,
        hits: [...state.hits, ...kept],
        updatedAt: io.now().toISOString(),
      }
      await writeJson(scanPath(io, index, crawl, target), state)
    }
  } catch (e) {
    if (!(e instanceof CrawlError) || !e.retryable) throw e
    busy = true
  }
  return { pagesRead, busy, done: state.pages >= 0 && state.next >= state.pages, state }
}
