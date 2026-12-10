import keywords from '../../config/keywords.vi.json'
import type { Area } from '../area'
import { canonicalUrl } from '../registry'
import { fold } from '../text'

/*
 * Common Crawl URL index records and the pure rules over them (ADR 0038): reading index
 * lines, SURT keys, which URLs look like venue pages, and which area a URL names.
 */

/** One capture in the URL index (the fields we use). */
export type CdxRecord = {
  urlkey: string
  timestamp: string
  url: string
  mime: string
  status: string
  filename: string
  offset: number
  length: number
  charset: string | null
  languages: string | null
}

/** Fields as the index writes them: numbers as strings, optional detection fields. */
type RawCdx = Record<string, unknown>

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null)

/** A record from parsed JSON (CDX API line or the JSON part of a zipnum line); null if incomplete. */
export function cdxRecord(raw: RawCdx, urlkey?: string, timestamp?: string): CdxRecord | null {
  const url = str(raw.url)
  const filename = str(raw.filename)
  const offset = Number(str(raw.offset))
  const length = Number(str(raw.length))
  const key = urlkey ?? str(raw.urlkey)
  const ts = timestamp ?? str(raw.timestamp)
  if (!url || !filename || !key || !ts) return null
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0) {
    return null
  }
  // Only Common Crawl's own data paths, so a record can never point a request elsewhere.
  if (!/^crawl-data\/CC-MAIN-\d{4}-\d{2}\/[\w./-]+\.warc\.gz$/.test(filename)) return null
  return {
    urlkey: key,
    timestamp: ts,
    url,
    mime: str(raw['mime-detected']) ?? str(raw.mime) ?? '',
    status: str(raw.status) ?? '',
    filename,
    offset,
    length,
    charset: str(raw.charset),
    languages: str(raw.languages),
  }
}

/** A zipnum index line: `<surt> <timestamp> <json>`. */
export function parseCdxLine(line: string): CdxRecord | null {
  const a = line.indexOf(' ')
  const b = a < 0 ? -1 : line.indexOf(' ', a + 1)
  if (b < 0) return null
  try {
    return cdxRecord(
      JSON.parse(line.slice(b + 1)) as RawCdx,
      line.slice(0, a),
      line.slice(a + 1, b),
    )
  } catch {
    return null
  }
}

/** SURT host key: `www.datsan247.com` -> `com,datsan247`. */
export function surtHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/^www\d*\./, '')
    .replace(/\.$/, '')
    .split('.')
    .reverse()
    .join(',')
}

/** Does a record's urlkey belong to this host (or its subdomains)? */
export function urlkeyInHost(urlkey: string, hostKey: string): boolean {
  return urlkey.startsWith(`${hostKey})`) || urlkey.startsWith(`${hostKey},`)
}

export type UrlFilter = {
  keywords: readonly string[]
  exclude: readonly string[]
  /** Hosts never used (sites that refuse AI crawlers, social networks...). */
  excludeHosts: readonly string[]
  /** Host name patterns never used (newspapers: their articles are not venue pages). */
  excludeHostPatterns?: readonly RegExp[]
}

export const DEFAULT_URL_FILTER: UrlFilter = {
  keywords: keywords.commonCrawl.urlKeywords,
  exclude: keywords.commonCrawl.excludeUrlKeywords,
  excludeHosts: [],
  excludeHostPatterns: keywords.commonCrawl.excludeHostPatterns.map((p) => new RegExp(p)),
}

/** A URL as one lowercase slug: decoded, folded, everything else `-`. */
export function urlSlug(url: string): string {
  let s = url
  try {
    s = decodeURIComponent(url)
  } catch {
    // keep it encoded
  }
  return `-${fold(s.replace(/^https?:\/\//i, ''))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}-`
}

const hostMatches = (host: string, pattern: string) => {
  const p = pattern.toLowerCase().replace(/^www\./, '')
  return host === p || host.endsWith(`.${p}`)
}

export type RecordVerdict =
  'keep' | 'not_html' | 'not_ok' | 'excluded_host' | 'no_keyword' | 'article'

/**
 * A page whose last path segment carries a long number is an article or a classified ad
 * (`...-20250830154323807.chn`, `...-a737313.html`, `..._152257.html`), not a venue's page
 * (ADR 0048: none of those Common Crawl kept was one).
 */
const ARTICLE_ID = /\d{5,}/

export function isArticleUrl(url: URL): boolean {
  const last = url.pathname.replace(/\/+$/, '').split('/').pop() ?? ''
  return ARTICLE_ID.test(last)
}

/** Whether an index record is worth reading: a 200 HTML page whose URL names a venue keyword. */
export function judgeRecord(r: CdxRecord, f: UrlFilter = DEFAULT_URL_FILTER): RecordVerdict {
  if (r.status !== '200') return 'not_ok'
  if (!/html/.test(r.mime)) return 'not_html'
  let host: string
  try {
    host = new URL(r.url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return 'not_ok'
  }
  if (f.excludeHosts.some((h) => hostMatches(host, h))) return 'excluded_host'
  if (f.excludeHostPatterns?.some((p) => p.test(host))) return 'excluded_host'
  // Exclusions are whole words of the slug: "tag" must not exclude "san-bong-tagore".
  const slug = urlSlug(r.url)
  if (f.exclude.some((k) => slug.includes(`-${k}-`))) return 'no_keyword'
  // The keyword must be in the path: on a site named after one (datsan247.com) every page
  // would match. A host that names one counts for its home page only (a venue's own site).
  const u = new URL(r.url)
  if (isArticleUrl(u)) return 'article'
  const path = urlSlug(`${u.pathname}${u.search}`)
  if (f.keywords.some((k) => path.includes(k))) return 'keep'
  const home = u.pathname === '/' && u.search === ''
  return home && f.keywords.some((k) => urlSlug(host).includes(k)) ? 'keep' : 'no_keyword'
}

const slugOf = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** URL slugs that name an area: its names, former provinces, localities and aliases. */
export function areaSlugs(
  area: Area,
  aliases: Record<string, string[]> = keywords.commonCrawl.areaAliases,
): string[] {
  const names = [
    area.name,
    area.nameEn ?? '',
    ...area.legacyProvinces,
    ...area.localities,
    ...(aliases[area.id] ?? []),
  ]
  const out = new Set<string>()
  for (const n of names) {
    const s = slugOf(n)
    if (s.length >= 2) {
      out.add(s)
      // "ha-noi" is also written "hanoi" in URLs.
      if (s.includes('-') && s.split('-').length <= 3) out.add(s.replace(/-/g, ''))
    }
  }
  return [...out]
}

/** The area ids whose slugs a URL names (as whole slug tokens). */
export function placesOf(
  url: string,
  slugsByArea: ReadonlyMap<string, readonly string[]>,
): string[] {
  const slug = urlSlug(url)
  const out: string[] = []
  for (const [id, slugs] of slugsByArea) {
    if (slugs.some((s) => slug.includes(`-${s}-`))) out.push(id)
  }
  return out
}

/**
 * The records an area run reads: URLs naming the area first, then URLs naming no area (the
 * page itself may place them), never URLs that name only other areas. One record per
 * canonical URL (the newest capture), at most `perHost` per host and `max` in all.
 */
export function selectForArea(
  records: readonly CdxRecord[],
  area: Area,
  areas: readonly Area[],
  opts: { perHost: number; max: number; aliases?: Record<string, string[]> },
): { selected: CdxRecord[]; otherArea: number; overHostCap: number; overRunCap: number } {
  const regional = areas.filter((a) => a.kind !== 'district' || a.id === area.id)
  const slugs = new Map(regional.map((a) => [a.id, areaSlugs(a, opts.aliases)] as const))
  const newest = new Map<string, CdxRecord>()
  for (const r of records) {
    const c = canonicalUrl(r.url)
    if (!c) continue
    const old = newest.get(c)
    if (!old || r.timestamp > old.timestamp) newest.set(c, r)
  }
  const placed: CdxRecord[] = []
  const unplaced: CdxRecord[] = []
  let otherArea = 0
  for (const r of [...newest.values()].sort((a, b) => a.urlkey.localeCompare(b.urlkey))) {
    const places = placesOf(r.url, slugs)
    if (places.includes(area.id)) placed.push(r)
    // A district run also takes URLs that name only its province (after its own).
    else if (places.every((p) => p === area.province)) unplaced.push(r)
    else otherArea++
  }
  const perHost = new Map<string, number>()
  const selected: CdxRecord[] = []
  let overHostCap = 0
  let overRunCap = 0
  for (const r of [...placed, ...unplaced]) {
    const host = new URL(r.url).hostname.replace(/^www\./, '')
    const n = perHost.get(host) ?? 0
    if (n >= opts.perHost) {
      overHostCap++
      continue
    }
    if (selected.length >= opts.max) {
      overRunCap++
      continue
    }
    perHost.set(host, n + 1)
    selected.push(r)
  }
  return { selected, otherArea, overHostCap, overRunCap }
}
