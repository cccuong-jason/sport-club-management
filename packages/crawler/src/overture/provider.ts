import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { findVnPhones, normalizeVnPhone, venueSport } from '@scm/contract'
import { readJson, statusError, tryLock, writeJson } from '../datasets/files'
import { CrawlError } from '../errors'
import type { FetchLike } from '../http'
import type { WardBoundaries } from '../osm-extract/ward-boundaries'
import { hostOf } from '../registry'
import {
  cleanName,
  loadOvertureConfig,
  overtureClassifier,
  overtureRulesHash,
  type KeepReason,
  type OvertureConfig,
} from './classify'
import { textGuard, type TextGuard } from './contact'
import { withoutAddress, withoutDuplicates } from './duplicates'
import { openPlaces, readGroup, type RangeReader } from './parquet'

/*
 * Overture's Places as a local dataset of Vietnam's sports venues (ADR 0073):
 *
 *   1. Ask the public catalog (STAC) for the newest release, at most every `minCheckHours`.
 *   2. Same release and rules as the cached file: nothing to read.
 *   3. Otherwise read, by byte range, the row groups that touch a ward outline, one after the
 *      other; keep the venues, count the rest by reason, and store the result as JSON. The 34
 *      province runs of the month read that JSON.
 *
 * What is dropped is never stored: only its id (to tell "still in the release" from "gone") and
 * a count. E-mail addresses are not requested at all.
 */

const RELEASE = /^\d{4}-\d{2}-\d{2}\.\d{1,3}$/
const STAC_HOST = 'stac.overturemaps.org'
const DATA_HOST = 'overturemaps-us-west-2.s3.us-west-2.amazonaws.com'
export const PLACES_FORMAT = 'overture-places-v1'

const COLUMNS = [
  'id',
  'confidence',
  'websites',
  'socials',
  'phones',
  'addresses',
  'names',
  'sources',
  'operating_status',
  'taxonomy',
  'bbox',
]

/** Lists as Parquet gives them: null, or items that may be null. */
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item.nullish())
    .nullish()
    .transform((v) => (v ?? []).filter((x): x is NonNullable<typeof x> => x != null))

const text = z.string().nullish()

const Row = z.object({
  id: z.uuid(),
  confidence: z.number().nullish(),
  websites: list(z.string()),
  socials: list(z.string()),
  phones: list(z.string()),
  addresses: list(z.object({ freeform: text, locality: text, region: text, country: text })),
  names: z.object({ primary: text }).nullish(),
  sources: list(z.object({ property: text, dataset: text, license: text, record_id: text })),
  operating_status: text,
  taxonomy: z.object({ primary: text, hierarchy: list(z.string()) }).nullish(),
  bbox: z.object({ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() }),
})
type Row = z.infer<typeof Row>

export const OverturePlace = z.object({
  /** Overture's stable id (GERS). */
  id: z.uuid(),
  name: z.string().min(1),
  sports: z.array(venueSport).min(1),
  reason: z.enum(['name_place', 'name_and_category', 'category_and_place']),
  category: z.string().nullable(),
  confidence: z.number(),
  lat: z.number(),
  lng: z.number(),
  address: z.string().nullable(),
  /** Why the record's address was not kept: it held a contact or a person. Never the text. */
  addressDropped: z.enum(['phone', 'email', 'link', 'contact', 'person', 'advert']).nullable(),
  phones: z.array(z.string()),
  /** The venue's own site. */
  website: z.string().nullable(),
  /** The venue's page on a social network, never a personal profile, group or post. */
  socialPage: z.string().nullable(),
  /** Who the record comes from, with the licence of each. */
  sources: z.array(z.object({ dataset: z.string(), licence: z.string(), recordId: text })),
  provinceId: z.string(),
  wardCode: z.string(),
})
export type OverturePlace = z.infer<typeof OverturePlace>

const Counts = z.record(z.string(), z.number())

const PreparedFile = z.object({
  format: z.literal(PLACES_FORMAT),
  release: z.string().regex(RELEASE),
  rules: z.string(),
  /** Midnight UTC of the release's date: what runs are diffed by. */
  version: z.string(),
  sourceUrl: z.string(),
  outlinesMd5: z.string(),
  read: z.object({ bytes: z.number(), rows: z.number(), groups: z.number(), files: z.number() }),
  places: z.array(OverturePlace),
  /** Records about a sport that were not kept, per province id and reason. */
  dropped: z.record(z.string(), Counts),
  /** Ids of those records, per province id. */
  droppedIds: z.record(z.string(), z.array(z.string())),
})
export type PreparedPlaces = z.infer<typeof PreparedFile> & {
  /** True when this call read the release (false: cached). */
  downloaded: boolean
}

const State = z.object({ release: z.string().regex(RELEASE), checkedAt: z.string() })

export type OvertureLimits = {
  /** Stops a read that would take more than this from the public bucket. */
  maxBytes: number
  /** Time for the whole read. */
  timeoutMs: number
  /** Row groups in memory at once. */
  concurrency: number
  /** A larger group than this is refused: it would not fit the worker's memory. */
  maxGroupRows: number
}
export const DEFAULT_OVERTURE_LIMITS: OvertureLimits = {
  maxBytes: 1024 ** 3,
  timeoutMs: 20 * 60_000,
  concurrency: 2,
  maxGroupRows: 100_000,
}

export type OvertureProviderConfig = {
  /** The STAC catalog. */
  catalogUrl: string
  cacheDir: string
  fetch: FetchLike
  userAgent: string
  /** Ward outlines (from the cached OSM extract), or null before its first download. */
  boundaries: () => Promise<WardBoundaries | null>
  /** Hosts that are never a venue's own site (the registry's blocked hosts). */
  blockedHosts?: readonly string[]
  config?: OvertureConfig
  minCheckHours?: number
  limits?: Partial<OvertureLimits>
  now?: () => Date
}

const Catalog = z.object({ latest: z.string().regex(RELEASE) })
const Collection = z.object({ links: z.array(z.object({ rel: z.string(), href: z.string() })) })
const Item = z.object({
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  assets: z.object({ aws: z.object({ href: z.string() }) }),
})

const under = (host: string, blocked: readonly string[]) =>
  blocked.some((b) => host === b || host.endsWith(`.${b}`))

function httpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim())
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.')
      ? u
      : null
  } catch {
    return null
  }
}

/** Facebook paths that are a person, a group or a post, not a page. */
const NOT_A_PAGE = new Set([
  'people',
  'pages',
  'groups',
  'marketplace',
  'stories',
  'search',
  'media',
  'events',
  'photo',
  'photos',
  'share',
  'watch',
  'reel',
  'login',
  'hashtag',
])

/** A Facebook page's address, or null: the page itself, without its sub-pages and parameters. */
export function socialPageOf(raw: string): string | null {
  const u = httpUrl(raw)
  if (!u || !/(^|\.)facebook\.com$/.test(u.hostname.toLowerCase())) return null
  const [first] = u.pathname.split('/').filter(Boolean)
  if (
    !first ||
    /\.php$/i.test(first) ||
    NOT_A_PAGE.has(first.toLowerCase()) ||
    !/^[A-Za-z0-9.-]{3,100}$/.test(first)
  ) {
    return null
  }
  return `https://www.facebook.com/${first}`
}

function websiteOf(
  urls: readonly string[],
  blocked: readonly string[],
  guard: TextGuard,
): string | null {
  for (const raw of urls) {
    const u = httpUrl(raw)
    if (!u || under(hostOf(u.href), blocked) || u.href.length > 2048) continue
    if (!guard.contactInUrl(u.href)) return u.href
  }
  return null
}

/** The parts of the address as written, on one line each. */
const addressParts = (row: Row): string[] => {
  const a = row.addresses[0]
  if (!a?.freeform?.trim()) return []
  return (
    [a.freeform, a.locality, a.region]
      // Some records hold line breaks, also as the two characters of an escape.
      .map((p) => p?.replace(/(?:\\n|\s)+/g, ' ').trim() ?? '')
      .filter(Boolean)
  )
}

function joinAddress(parts: readonly string[]): string | null {
  const out: string[] = []
  for (const p of parts) {
    if (!out.some((o) => o.toLowerCase().includes(p.toLowerCase()))) out.push(p)
  }
  return out.length ? out.join(', ').slice(0, 500) : null
}

/** Ids as Overture writes them: anything else in these fields is somebody's text. */
const idOrNull = (v: string | null | undefined) => (v && /^[\w:./-]{1,200}$/.test(v) ? v : null)

export type PlaceDecision =
  | { place: Omit<OverturePlace, 'provinceId' | 'wardCode'> }
  /** `related`: about a sport, so it is counted; everything else is not our subject. */
  | { reason: string; related: boolean }

/** One record of the release: a venue, or why not. Pure. */
export function placeReader(cfg: OvertureConfig, blockedHosts: readonly string[] = []) {
  const classify = overtureClassifier(cfg)
  const guard = textGuard(cfg.text)
  const licences = new Set(cfg.licences.allowed)
  return (row: Row): PlaceDecision => {
    const raw = row.names?.primary?.trim()
    if (!raw) return { reason: 'no_name', related: false }
    const verdict = classify(raw, row.taxonomy?.hierarchy ?? [])
    const no = (reason: string) => ({
      reason,
      related: verdict.venue || verdict.sportRelated,
    })
    if (!verdict.venue && !verdict.sportRelated) return no(verdict.reason)
    const country = row.addresses[0]?.country
    if (country && country !== cfg.country) return no('other_country')
    // Every source of the record counts, those of single properties too.
    if (row.sources.length === 0 || row.sources.some((s) => !licences.has(s.license ?? ''))) {
      return no('licence')
    }
    if (row.operating_status === 'permanently_closed') return no('closed')
    if ((row.confidence ?? 0) < cfg.minConfidence) return no('low_confidence')
    if (!verdict.venue) return no(verdict.reason)
    const name = cleanName(raw).slice(0, 300)
    if (!name) return no('no_name')
    if (guard.contactIn(raw)) return no('contact_in_name')
    const parts = addressParts(row)
    // The place is somewhere else, and nothing says where.
    if (parts.some(guard.saysPinIsWrong)) return no('pin_wrong')
    const inAddress = guard.contactIn(parts.join(', '))
    const address = inAddress ? null : joinAddress(parts)
    const short = withoutAddress(name, address)
    const phones = new Set<string>()
    for (const p of row.phones) {
      const e164 = normalizeVnPhone(p)
      if (e164) phones.add(e164)
    }
    const round = (n: number) => Math.round(n * 1e6) / 1e6
    return {
      place: {
        id: row.id,
        // What is left must still say that it is this kind of place.
        name: classify(short, row.taxonomy?.hierarchy ?? []).venue ? short : name,
        sports: verdict.sports,
        reason: verdict.reason satisfies KeepReason,
        category: idOrNull(row.taxonomy?.primary),
        confidence: Math.round((row.confidence ?? 0) * 1000) / 1000,
        lat: round((row.bbox.ymin + row.bbox.ymax) / 2),
        lng: round((row.bbox.xmin + row.bbox.xmax) / 2),
        address,
        addressDropped: inAddress,
        phones: [...phones],
        website: websiteOf(row.websites, blockedHosts, guard),
        socialPage:
          [...row.socials, ...row.websites]
            .map(socialPageOf)
            .find((p) => p !== null && !guard.contactInUrl(p)) ?? null,
        sources: row.sources
          // Overture's own signals (a confidence, a status) are not where the place comes from.
          .filter((s) => !s.property)
          .map((s) => ({
            dataset: idOrNull(s.dataset) ?? 'unknown',
            licence: s.license!,
            recordId: idOrNull(s.record_id),
          })),
      },
    }
  }
}

/**
 * The numbers of a record whose name or address is about a person (a coach's advert). The same
 * advert is often put on several courts, so these numbers are taken off every other place too.
 */
export function personalPhones(cfg: OvertureConfig) {
  const guard = textGuard(cfg.text)
  return (row: Row): string[] => {
    const text = [row.names?.primary ?? '', ...addressParts(row)].join(', ')
    if (!guard.aboutPerson(text)) return []
    return [...row.phones.map(normalizeVnPhone), ...findVnPhones(text)].filter((p) => p !== null)
  }
}

export function overtureProvider(cfg: OvertureProviderConfig) {
  const now = cfg.now ?? (() => new Date())
  const config = cfg.config ?? loadOvertureConfig()
  const rules = overtureRulesHash(config)
  const limits = { ...DEFAULT_OVERTURE_LIMITS, ...cfg.limits }
  const statePath = join(cfg.cacheDir, 'release.json')
  const fileOf = (release: string) => join(cfg.cacheDir, `places-${release}.json`)
  let memo: PreparedPlaces | null = null
  let inflight: Promise<PreparedPlaces> | null = null

  async function request(url: string, host: string, signal: AbortSignal, range?: string) {
    // Links come from the catalog: only its own hosts are ever asked.
    const u = httpUrl(url)
    if (!u || u.protocol !== 'https:' || u.hostname !== host) {
      throw new CrawlError('upstream_invalid', false)
    }
    let res: Response
    try {
      res = await cfg.fetch(u.href, {
        headers: { 'user-agent': cfg.userAgent, ...(range ? { range } : {}) },
        redirect: 'error',
        signal,
      })
    } catch (e) {
      if (signal.aborted) throw new CrawlError('timeout', true)
      throw e instanceof CrawlError ? e : new CrawlError('network_error', true)
    }
    const err = statusError(res.status)
    if (err) {
      await res.body?.cancel()
      throw err
    }
    return res
  }

  async function json<T>(url: string, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
    const res = await request(url, STAC_HOST, signal)
    const parsed = schema.safeParse(await res.json().catch(() => null))
    if (!parsed.success) throw new CrawlError('upstream_invalid', true)
    return parsed.data
  }

  async function latest(signal: AbortSignal): Promise<string> {
    const state = State.safeParse(await readJson(statePath))
    const minCheckMs = (cfg.minCheckHours ?? 20) * 3_600_000
    if (state.success && now().getTime() - Date.parse(state.data.checkedAt) < minCheckMs) {
      return state.data.release
    }
    const { latest: release } = await json(cfg.catalogUrl, Catalog, signal)
    // Releases are dated, so their names sort by age: never go back to an older one.
    const newest = state.success && state.data.release > release ? state.data.release : release
    await writeJson(statePath, { release: newest, checkedAt: now().toISOString() })
    return newest
  }

  function rangeReader(url: string, signal: AbortSignal, spend: (bytes: number) => void) {
    return async (): Promise<RangeReader> => {
      const head = await request(url, DATA_HOST, signal, 'bytes=0-3')
      await head.arrayBuffer()
      const size = Number(/\/(\d+)$/.exec(head.headers.get('content-range') ?? '')?.[1])
      if (head.status !== 206 || !Number.isSafeInteger(size)) {
        throw new CrawlError('upstream_invalid', false)
      }
      return {
        size,
        async read(start, end) {
          spend(end - start)
          for (let attempt = 0; ; attempt++) {
            try {
              const res = await request(url, DATA_HOST, signal, `bytes=${start}-${end - 1}`)
              // 200 would be the whole file.
              if (res.status !== 206) {
                await res.body?.cancel()
                throw new CrawlError('upstream_invalid', false)
              }
              const bytes = await res.arrayBuffer().catch(() => {
                throw new CrawlError(signal.aborted ? 'timeout' : 'network_error', true)
              })
              if (bytes.byteLength !== end - start) throw new CrawlError('network_error', true)
              return bytes
            } catch (e) {
              if (attempt >= 2 || signal.aborted || !(e instanceof CrawlError) || !e.retryable) {
                throw e
              }
              await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
            }
          }
        },
      }
    }
  }

  async function readRelease(release: string, signal: AbortSignal) {
    const boundaries = await cfg.boundaries()
    // The province comes from the outlines, never from a box: no outlines, no places.
    if (!boundaries || boundaries.size === 0) throw new CrawlError('outlines_missing', false)
    const collectionUrl = new URL(`${release}/places/place/collection.json`, cfg.catalogUrl).href
    const { links } = await json(collectionUrl, Collection, signal)
    const items = []
    for (const l of links) {
      if (l.rel === 'item')
        items.push(await json(new URL(l.href, collectionUrl).href, Item, signal))
    }
    if (items.length === 0) throw new CrawlError('upstream_invalid', true)

    const read = { bytes: 0, rows: 0, groups: 0, files: 0 }
    const spend = (bytes: number) => {
      read.bytes += bytes
      if (read.bytes > limits.maxBytes) throw new CrawlError('too_large', false)
    }
    const decide = placeReader(config, cfg.blockedHosts)
    const personalOf = personalPhones(config)
    /** In memory only, until the release is read. */
    const personal = new Set<string>()
    const places: OverturePlace[] = []
    const dropped: Record<string, Record<string, number>> = {}
    const droppedIds: Record<string, string[]> = {}
    const take = (raw: Record<string, unknown>) => {
      const parsed = Row.safeParse(raw)
      if (!parsed.success) {
        count('none', 'invalid_record')
        return
      }
      const row = parsed.data
      const d = decide(row)
      if ('reason' in d && !d.related) return
      for (const p of personalOf(row)) personal.add(p)
      const at = {
        lat: (row.bbox.ymin + row.bbox.ymax) / 2,
        lng: (row.bbox.xmin + row.bbox.xmax) / 2,
      }
      const unit = boundaries.unitAt(at, 0)
      if (!unit) {
        // Abroad, at sea or in a gap between outlines. Abroad is not ours to count.
        if (!('reason' in d) || d.reason !== 'other_country') count('none', 'no_ward')
        return
      }
      if ('place' in d) {
        places.push({ ...d.place, provinceId: unit.provinceId, wardCode: unit.code })
      } else {
        count(unit.provinceId, d.reason)
        ;(droppedIds[unit.provinceId] ??= []).push(row.id)
      }
    }
    const count = (provinceId: string, reason: string) => {
      const c = (dropped[provinceId] ??= {})
      c[reason] = (c[reason] ?? 0) + 1
    }

    for (const { bbox, assets } of items) {
      const [west, south, east, north] = bbox
      if (!boundaries.touches({ west, south, east, north })) continue
      if (!assets.aws.href.includes(`/release/${release}/theme=places/type=place/`)) {
        throw new CrawlError('upstream_invalid', false)
      }
      read.files++
      const file = await rangeReader(assets.aws.href, signal, spend)()
      const { metadata, groups } = await openPlaces(file)
      const queue = groups.filter((g) => boundaries.touches(g.box))
      if (queue.some((g) => g.rows > limits.maxGroupRows)) throw new CrawlError('too_large', false)
      let next = 0
      const work = async () => {
        while (next < queue.length) {
          const group = queue[next++]!
          for (const row of await readGroup(file, metadata, group, COLUMNS)) take(row)
          read.groups++
          read.rows += group.rows
        }
      }
      await Promise.all(Array.from({ length: limits.concurrency }, work))
    }
    if (read.rows === 0) throw new CrawlError('upstream_invalid', true)
    for (const p of places) p.phones = p.phones.filter((n) => !personal.has(n))
    const unique = withoutDuplicates(places)
    for (const p of unique.duplicates) {
      count(p.provinceId, 'duplicate')
      // Still in the release: a venue it already led to is not gone.
      ;(droppedIds[p.provinceId] ??= []).push(p.id)
    }
    unique.places.sort((a, b) => (a.id < b.id ? -1 : 1))
    for (const ids of Object.values(droppedIds)) ids.sort()
    return {
      format: PLACES_FORMAT as typeof PLACES_FORMAT,
      release,
      rules,
      version: `${release.slice(0, 10)}T00:00:00.000Z`,
      sourceUrl: collectionUrl,
      outlinesMd5: boundaries.md5,
      read,
      places: unique.places,
      dropped,
      droppedIds,
    }
  }

  async function prepareOnce(): Promise<PreparedPlaces> {
    const unlock = await tryLock(cfg.cacheDir, 'overture', now, 2 * 3_600_000)
    if (!unlock) throw new CrawlError('extract_busy', true)
    try {
      const signal = AbortSignal.timeout(limits.timeoutMs)
      const release = await latest(signal)
      if (memo?.release === release) return { ...memo, downloaded: false }
      const cached = PreparedFile.safeParse(await readJson(fileOf(release)))
      if (cached.success && cached.data.rules === rules) {
        memo = { ...cached.data, downloaded: false }
        return memo
      }
      const fresh = await readRelease(release, signal)
      await writeJson(fileOf(release), fresh)
      // Older releases hold phone numbers nobody reads again.
      for (const name of await readdir(cfg.cacheDir)) {
        if (/^places-[\d.-]+\.json$/.test(name) && name !== `places-${release}.json`) {
          await rm(join(cfg.cacheDir, name), { force: true })
        }
      }
      memo = { ...fresh, downloaded: false }
      return { ...fresh, downloaded: true }
    } finally {
      await unlock()
    }
  }

  return {
    /** The newest release's sports venues. Reads the bucket once per release and rule set. */
    async prepare(): Promise<PreparedPlaces> {
      if (inflight) return { ...(await inflight), downloaded: false }
      inflight = prepareOnce()
      try {
        return await inflight
      } finally {
        inflight = null
      }
    },
  }
}
export type OvertureProvider = ReturnType<typeof overtureProvider>
