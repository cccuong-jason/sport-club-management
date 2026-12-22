import { createReadStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { CrawlError } from '../errors'
import type { FetchLike } from '../http'
import {
  downloadFile,
  exists,
  md5File,
  readJson,
  safeFileName,
  statusError,
  tryLock,
  writeJson,
} from '../datasets/files'
import {
  clusterVenues,
  DEFAULT_CLUSTER_OPTIONS,
  type ClusterOptions,
  type ClusterStats,
  type ExtractVenue,
} from './cluster'
import { anchorFinder } from './anchors'
import { addCourtVenues, type CourtStats } from './courts'
import { parseExtract, type ExtractHeader, type ExtractOpener, type ParseStats } from './parse'
import type { NamePhrases } from './tags'

/*
 * The OSM extract as a local, verified, parsed dataset (ADR 0038):
 *
 *   1. Ask for the published md5 (`<url>.md5`, a few bytes). The same md5 as the cached file:
 *      nothing to download. Checked at most every `minCheckHours`.
 *   2. Otherwise download the file (the "-latest" URL redirects to the dated file, which is
 *      what Geofabrik recommends fetching), md5 computed while streaming. A mismatch reads the
 *      md5 again once (the extract may have been replaced while we downloaded), then fails.
 *   3. Parse it once per md5 into venues (parse + cluster) and keep them as JSON next to it.
 *      Every province run of the week reads that JSON instead of the 335 MB file.
 *
 * One process at a time per cache directory (a lock file); another one gets the retryable
 * `extract_busy` and its job tries again later.
 */

export type ExtractConfig = {
  /** The extract URL (Geofabrik's "-latest" name). */
  url: string
  /** Published checksum, `<md5>  <file name>`; default `<url>.md5`. */
  md5Url?: string
  cacheDir: string
  fetch: FetchLike
  userAgent: string
  now?: () => Date
  /** Do not ask for a new md5 more often than this. */
  minCheckHours?: number
  maxBytes?: number
  timeoutMs?: number
  cluster?: ClusterOptions
  phrases?: NamePhrases
  /** Opens the downloaded file for a parse pass (tests pass fixtures). */
  open?: (path: string) => ExtractOpener
}

export type PreparedExtract = {
  /** The data's replication time (else the download time): the version runs are diffed by. */
  version: string
  md5: string
  /** The dated URL the bytes came from. */
  sourceUrl: string
  bytes: number
  downloadedAt: string
  /** True when this call downloaded the file (false: cached). */
  downloaded: boolean
  header: ExtractHeader
  parse: ParseStats
  cluster: ClusterStats
  /** The other sports (ADR 0058). */
  courts?: CourtStats
  venues: ExtractVenue[]
}

const Manifest = z.object({
  file: z.string().regex(/^[a-z0-9._-]+$/),
  md5: z.string().regex(/^[a-f0-9]{32}$/),
  bytes: z.number().int().nonnegative(),
  sourceUrl: z.string().url(),
  downloadedAt: z.string(),
  checkedAt: z.string(),
})
type Manifest = z.infer<typeof Manifest>

// v2 (ADR 0040): unnamed venues carry their anchors; a v1 cache is parsed again.
// v3 (ADR 0058): venues of the other sports.
export const PARSED_FORMAT = 'osm-extract-venues-v3'

/** `<md5>  <name>` (md5sum format); null when it is not one. */
export function parseMd5File(text: string): string | null {
  const m = /^([a-f0-9]{32})\b/i.exec(text.trim())
  return m ? m[1]!.toLowerCase() : null
}

export function extractProvider(cfg: ExtractConfig) {
  const now = cfg.now ?? (() => new Date())
  const dir = cfg.cacheDir
  const manifestPath = join(dir, 'extract.json')
  const md5Url = cfg.md5Url ?? `${cfg.url}.md5`
  const opener =
    cfg.open ??
    ((path: string): ExtractOpener =>
      () =>
        createReadStream(path, { highWaterMark: 1 << 20 }))
  let memo: { md5: string; value: Promise<PreparedExtract> } | null = null
  let inflight: Promise<PreparedExtract> | null = null

  async function remoteMd5(): Promise<string> {
    let res: Response
    try {
      res = await cfg.fetch(md5Url, {
        headers: { 'user-agent': cfg.userAgent },
        redirect: 'follow',
        signal: AbortSignal.timeout(30_000),
      })
    } catch {
      throw new CrawlError('network_error', true)
    }
    const err = statusError(res.status)
    if (err) {
      await res.body?.cancel()
      throw err
    }
    const md5 = parseMd5File(await res.text())
    if (!md5) throw new CrawlError('upstream_invalid', true)
    return md5
  }

  /** The verified file on disk, downloading it when the published md5 changed. */
  async function ensureFile(): Promise<{ manifest: Manifest; downloaded: boolean }> {
    const parsed = Manifest.safeParse(await readJson(manifestPath))
    const cached = parsed.success ? parsed.data : null
    const cachedFile = cached ? join(dir, cached.file) : null
    const haveFile = cachedFile !== null && (await exists(cachedFile))
    const minCheckMs = (cfg.minCheckHours ?? 20) * 3_600_000
    if (cached && haveFile && now().getTime() - Date.parse(cached.checkedAt) < minCheckMs) {
      return { manifest: cached, downloaded: false }
    }
    const expected = await remoteMd5()
    if (cached && haveFile && cached.md5 === expected) {
      const manifest = { ...cached, checkedAt: now().toISOString() }
      await writeJson(manifestPath, manifest)
      return { manifest, downloaded: false }
    }
    const tmpName = 'download.osm.pbf'
    const got = await downloadFile(cfg.fetch, cfg.url, join(dir, tmpName), {
      userAgent: cfg.userAgent,
      maxBytes: cfg.maxBytes ?? 2 * 1024 ** 3,
      timeoutMs: cfg.timeoutMs ?? 60 * 60_000,
    })
    if (got.md5 !== expected && got.md5 !== (await remoteMd5())) {
      await rm(join(dir, tmpName), { force: true })
      throw new CrawlError('checksum_mismatch', true)
    }
    const file = safeFileName(basename(new URL(got.url).pathname)) || 'extract.osm.pbf'
    await rename(join(dir, tmpName), join(dir, file))
    if (cachedFile && cached!.file !== file) await rm(cachedFile, { force: true })
    const at = now().toISOString()
    const manifest: Manifest = {
      file,
      md5: got.md5,
      bytes: got.bytes,
      sourceUrl: got.url,
      downloadedAt: at,
      checkedAt: at,
    }
    await writeJson(manifestPath, manifest)
    return { manifest, downloaded: true }
  }

  async function parsed(manifest: Manifest, downloaded: boolean): Promise<PreparedExtract> {
    const path = join(dir, `venues-${manifest.md5}.json`)
    const cachedJson = (await readJson(path)) as (PreparedExtract & { format?: string }) | null
    if (cachedJson && cachedJson.format === PARSED_FORMAT && cachedJson.md5 === manifest.md5) {
      const { format: _f, ...rest } = cachedJson
      return { ...rest, downloaded }
    }
    const file = join(dir, manifest.file)
    // A file damaged on disk since it was verified is downloaded again next time.
    if ((await md5File(file)) !== manifest.md5) {
      await rm(manifestPath, { force: true })
      throw new CrawlError('checksum_mismatch', true)
    }
    const result = await parseExtract(opener(file), { phrases: cfg.phrases })
    const clusterOptions = cfg.cluster ?? DEFAULT_CLUSTER_OPTIONS
    const { venues: football, stats } = clusterVenues(result.features, clusterOptions)
    const { venues, stats: courts } = addCourtVenues(result.features, football, clusterOptions)
    const anchorsOf = anchorFinder(result.anchors)
    for (const v of venues) if (v.name === null) v.anchors = anchorsOf(v.geometry)
    const prepared: PreparedExtract = {
      version: result.header.replicationTimestamp ?? manifest.downloadedAt,
      md5: manifest.md5,
      sourceUrl: manifest.sourceUrl,
      bytes: manifest.bytes,
      downloadedAt: manifest.downloadedAt,
      downloaded,
      header: result.header,
      parse: result.stats,
      cluster: stats,
      courts,
      venues,
    }
    await writeJson(path, { format: PARSED_FORMAT, ...prepared })
    return prepared
  }

  return {
    /**
     * The current extract, parsed. Downloads and parses only when the published md5 changed
     * (or the cache is empty); otherwise reads the cached venues.
     */
    async prepare(): Promise<PreparedExtract> {
      // Callers in this process (one run per province, started together) share one prepare;
      // only another process gets `extract_busy`.
      if (inflight) return { ...(await inflight), downloaded: false }
      inflight = (async () => {
        const release = await tryLock(dir, 'osm-extract', now, 2 * 3_600_000)
        if (!release) throw new CrawlError('extract_busy', true)
        try {
          const { manifest, downloaded } = await ensureFile()
          if (!memo || memo.md5 !== manifest.md5) {
            memo = { md5: manifest.md5, value: parsed(manifest, downloaded) }
            memo.value.catch(() => (memo = null))
          }
          const value = await memo.value
          return { ...value, downloaded }
        } finally {
          await release()
        }
      })()
      try {
        return await inflight
      } finally {
        inflight = null
      }
    },
  }
}
export type ExtractProvider = ReturnType<typeof extractProvider>
