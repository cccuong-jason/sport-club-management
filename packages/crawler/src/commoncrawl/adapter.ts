import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import type { Area } from '../area'
import { CrawlError } from '../errors'
import { readBytes, safeFileName, tryLock, writeBytes } from '../datasets/files'
import { detectPublishedAt } from '../html'
import type { FetchLike } from '../http'
import type { SourceDefinition } from '../registry'
import type {
  FetchRef,
  MapResult,
  RawDocument,
  SourceAdapter,
  StoredDocument,
} from '../sources/types'
import { DEFAULT_URL_FILTER, selectForArea, type CdxRecord } from './cdx'
import {
  advanceScan,
  cdxApiIndex,
  loadScan,
  politeGet,
  zipnumIndex,
  type CcIndex,
  type CcIo,
  type IndexTarget,
} from './index-backends'
import { decodeBody, parseWarcRecord, stripArchivedScripts } from './warc'

/*
 * Source adapter `commoncrawl` (ADR 0036): venue pages found in Common Crawl's archive instead
 * of on the live web.
 *
 *   discover  advances the index scans by a page budget (the known directory hosts over the
 *             last few crawls, then every .vn capture of the newest crawl, filtered by venue
 *             keywords in the URL), then picks this area's records from everything scanned so
 *             far: URLs that name the area, then URLs that name no area. Scans live in the
 *             cache directory and resume where the last run stopped, so a full .vn scan is
 *             spread over many runs; a run never waits for it.
 *   fetch     one capture by byte range from data.commoncrawl.org (cached on disk, so the next
 *             area's run does not ask again), unpacked from its WARC record. Scripts are
 *             stripped (JSON-LD kept) before storage.
 *   map       a page on a directory site goes to that site's parser; anything else returns null
 *             and goes through the extractor and the gates like any web page.
 *   follow-ups  a page that yielded a candidate offers its live URL to the frontier, where the
 *             web_page (or directory) source fetches it fresh, respecting robots.txt.
 */

export const CommonCrawlSettings = z.object({
  index: z.enum(['zipnum', 'cdx_api']).default('zipnum'),
  cdxApiUrl: z.url().default('https://index.commoncrawl.org'),
  /** Explicit crawl ids, newest first; empty: the newest from Common Crawl's list. */
  crawls: z.array(z.string().regex(/^CC-MAIN-\d{4}-\d{2}$/)).default([]),
  /** Top-level domains scanned in full in the newest crawl. */
  tlds: z.array(z.string().regex(/^[a-z]{2,10}$/)).default(['vn']),
  /** Directory hosts read in the newest `hostCrawls` crawls (they may be outside .vn). */
  hosts: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).default([]),
  hostCrawls: z.number().int().min(1).max(12).default(1),
  /** Hosts never used: sites that refuse AI crawlers stay refused here too (ADR 0035). */
  excludeHosts: z.array(z.string()).default([]),
  /** Index pages (blocks of ~3 000 captures) one run may read. */
  indexPagesPerRun: z.number().int().min(0).max(5000).default(120),
  maxRecordsPerRun: z.number().int().min(1).max(5000).default(300),
  maxRecordsPerHost: z.number().int().min(1).max(500).default(25),
  /** Priority of a live URL offered after its archived page yielded a venue; 0 offers none. */
  liveRefetchPriority: z.number().int().min(0).max(100).default(55),
  terms: z.url().default('https://commoncrawl.org/terms-of-use'),
})
export type CommonCrawlSettings = z.infer<typeof CommonCrawlSettings>

export type CommonCrawlDeps = {
  /** Null when the worker has no cache directory: the source is then not configured. */
  cacheDir: string | null
  fetch: FetchLike
  userAgent: string
  areas: readonly Area[]
  /** Hosts nobody fetches (registry blockedHosts). */
  blockedHosts: readonly string[]
  /**
   * The registry's router for live URLs: a capture it would not fetch live (blocked host, a
   * directory site's path outside its allowed paths) is not read from the archive either.
   */
  route?: (url: string) => { sourceId: string } | { skip: string }
  /** The adapter whose parser reads pages of this URL's site (directory sources), if any. */
  parserFor?: (url: string) => SourceAdapter | null
  /** Overrides the index backend (tests). */
  index?: CcIndex
  sleep?: (ms: number) => Promise<void>
}

/** A capture as a fetch ref (not a URL, so it is fetched by this source, not the frontier). */
export function captureRef(
  r: Pick<CdxRecord, 'filename' | 'offset' | 'length' | 'timestamp' | 'url'>,
) {
  return `cc|${r.offset}|${r.length}|${r.timestamp}|${r.filename}|${r.url}`
}

export function parseCaptureRef(ref: string) {
  const parts = ref.split('|')
  if (parts.length < 6 || parts[0] !== 'cc') return null
  const [, offset, length, timestamp, filename, ...url] = parts
  const r = {
    offset: Number(offset),
    length: Number(length),
    timestamp: timestamp!,
    filename: filename!,
    url: url.join('|'),
  }
  if (
    !Number.isSafeInteger(r.offset) ||
    r.offset < 0 ||
    !Number.isSafeInteger(r.length) ||
    r.length <= 0
  ) {
    return null
  }
  if (r.length > 16 * 1024 * 1024) return null
  if (
    !/^crawl-data\/CC-MAIN-\d{4}-\d{2}\/[\w./-]+\.warc\.gz$/.test(r.filename) ||
    r.filename.includes('..')
  ) {
    return null
  }
  if (!/^https?:\/\//.test(r.url)) return null
  return r
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export function commonCrawlAdapter(def: SourceDefinition, deps: CommonCrawlDeps): SourceAdapter {
  const settings = CommonCrawlSettings.parse(def.settings)
  const base = (def.baseUrl ?? 'https://data.commoncrawl.org').replace(/\/+$/, '')
  const index =
    deps.index ??
    (settings.index === 'zipnum' ? zipnumIndex(base) : cdxApiIndex(settings.cdxApiUrl))
  const filter = {
    ...DEFAULT_URL_FILTER,
    excludeHosts: [...settings.excludeHosts, ...deps.blockedHosts],
  }
  const sleep = deps.sleep ?? realSleep
  const io = (http: CcIo['http'], now: () => Date): CcIo => ({
    http,
    fetch: deps.fetch,
    userAgent: deps.userAgent,
    cacheDir: deps.cacheDir!,
    now,
    sleep,
  })

  /** Targets in reading order: hosts over the last crawls (small), then whole TLDs. */
  async function targets(cc: CcIo): Promise<{ crawl: string; target: IndexTarget }[]> {
    const crawls = settings.crawls.length ? settings.crawls : await index.crawls(cc)
    if (crawls.length === 0) throw new CrawlError('index_unavailable', true)
    const out: { crawl: string; target: IndexTarget }[] = []
    for (const crawl of crawls.slice(0, settings.hostCrawls)) {
      for (const host of settings.hosts) out.push({ crawl, target: { kind: 'host', host } })
    }
    for (const tld of settings.tlds) out.push({ crawl: crawls[0]!, target: { kind: 'tld', tld } })
    return out
  }

  return {
    id: def.id,
    kind: def.candidateSource,
    granularity: 'area',
    requestsPerUnit: settings.indexPagesPerRun,
    availability: () =>
      !def.enabled
        ? { enabled: false, code: 'source_disabled' }
        : deps.cacheDir
          ? { enabled: true }
          : { enabled: false, code: 'source_not_configured' },

    async discover(ctx) {
      if (!deps.cacheDir) throw new CrawlError('source_not_configured', false)
      const cc = io(ctx.http, ctx.now)
      const plan = await targets(cc)
      const stats: Record<string, number> = {}
      const bump = (k: string, n = 1) => n && (stats[k] = (stats[k] ?? 0) + n)
      // One process advances the scans at a time; another one reads what is there.
      const release = await tryLock(join(deps.cacheDir, 'commoncrawl'), 'scan', ctx.now, 3_600_000)
      let budget = release ? settings.indexPagesPerRun : 0
      const hits: CdxRecord[] = []
      try {
        for (const { crawl, target } of plan) {
          if (budget > 0) {
            const p = await advanceScan(cc, index, crawl, target, budget, filter)
            budget -= p.pagesRead
            bump('cc_index_pages', p.pagesRead)
            if (p.busy) {
              bump('cc_index_busy')
              budget = 0
            }
            if (!p.done) bump('cc_scans_incomplete')
            hits.push(...p.state.hits)
          } else {
            const s = await loadScan(cc, index, crawl, target)
            if (!s || s.next < s.pages || s.pages < 0) bump('cc_scans_incomplete')
            hits.push(...(s?.hits ?? []))
          }
        }
      } finally {
        await release?.()
      }
      const routed: string[] = []
      const readable = hits.filter((h) => {
        const r = deps.route?.(h.url)
        if (r && 'skip' in r) routed.push(`cc_${r.skip}`)
        return !(r && 'skip' in r)
      })
      const pick = selectForArea(readable, ctx.area, deps.areas, {
        perHost: settings.maxRecordsPerHost,
        max: settings.maxRecordsPerRun,
      })
      bump('cc_captures_matched', hits.length)
      const skipped = [
        ...routed,
        ...Array<string>(pick.otherArea).fill('cc_other_area'),
        ...Array<string>(pick.overHostCap).fill('cc_host_cap'),
        ...Array<string>(pick.overRunCap).fill('cc_run_cap'),
      ]
      const refs: FetchRef[] = pick.selected.map((r) => ({
        source: def.id,
        ref: captureRef(r),
        priority: def.priority,
      }))
      return { refs, documents: [], skipped, stats }
    },

    async fetch(ref, ctx) {
      if (!deps.cacheDir) throw new CrawlError('source_not_configured', false)
      const r = parseCaptureRef(ref.ref)
      if (!r) throw new CrawlError('invalid_ref', false)
      const id = createHash('sha256').update(`${r.filename}:${r.offset}:${r.length}`).digest('hex')
      const cachePath = join(
        deps.cacheDir,
        'commoncrawl',
        'records',
        id.slice(0, 2),
        `${safeFileName(id)}.warc.gz`,
      )
      let bytes = await readBytes(cachePath)
      if (!bytes) {
        const res = await politeGet({ http: ctx.http, sleep }, `${base}/${r.filename}`, {
          headers: { range: `bytes=${r.offset}-${r.offset + r.length - 1}` },
          maxBytes: r.length + 1024,
        })
        if (res.status !== 206 && res.bytes.length !== r.length)
          throw new CrawlError('upstream_invalid', true)
        bytes = res.bytes
        await writeBytes(cachePath, bytes)
      }
      const warc = parseWarcRecord(bytes)
      if (warc.httpStatus !== 200) throw new CrawlError('archived_not_ok', false)
      const contentType = (warc.headers['content-type'] ?? 'text/html')
        .split(';')[0]!
        .trim()
        .toLowerCase()
      if (contentType !== 'text/html' && contentType !== 'application/xhtml+xml') {
        throw new CrawlError('unsupported_content_type', false)
      }
      const html = stripArchivedScripts(decodeBody(warc.body, warc.headers['content-type'], null))
      const capturedAt = warc.date ?? ctx.now().toISOString()
      const doc: RawDocument = {
        source: def.candidateSource,
        // The live URL: the same page fetched fresh later is the same source reference.
        sourceRef: r.url,
        url: r.url,
        kind: 'html',
        contentType: 'text/html',
        bytes: new TextEncoder().encode(html),
        httpStatus: warc.httpStatus,
        fetchedAt: ctx.now().toISOString(),
        // Facts on the page are as old as the capture (or the date the page states).
        publishedAt: detectPublishedAt(html) ?? capturedAt,
      }
      return doc
    },

    map(doc: StoredDocument): MapResult | null {
      const site = doc.meta.url ? deps.parserFor?.(doc.meta.url) : null
      return site ? site.map(doc) : null
    },

    followUpsAfterExtract(doc, mapped) {
      if (!doc.meta.url || mapped.candidates.length === 0 || settings.liveRefetchPriority === 0) {
        return []
      }
      return [
        {
          source: 'web_page',
          ref: doc.meta.url,
          url: doc.meta.url,
          priority: settings.liveRefetchPriority,
        },
      ]
    },
  }
}
