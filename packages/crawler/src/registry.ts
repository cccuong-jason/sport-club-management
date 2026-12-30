import { z } from 'zod'
import sourcesJson from '../config/sources.json'
import { isAllowed, parseRobots } from './robots'
import type { CrawlSourceKind } from './store'

/*
 * The source registry: which sites the crawler reads, how (adapter + its settings), how fast,
 * and under which robots policy. Defaults live in config/sources.json; the worker copies them
 * into the crawl_sources table at start (new rows only take `enabled` from the file, so an
 * operator's switch in the database wins) and builds adapters from the table. Adding a site is
 * mostly a new entry here plus, for a directory, a parser.
 */

const SLUG = /^[a-z][a-z0-9_]{1,40}$/

export const ADAPTERS = [
  'osm',
  'google_places',
  'web_page',
  'web_search',
  'directory',
  'osm_extract',
  'commoncrawl',
  'overture',
  'exa',
  'stub',
] as const
export type AdapterKind = (typeof ADAPTERS)[number]

export const CANDIDATE_SOURCES = [
  'google_places',
  'osm',
  'web_page',
  'facebook_page',
  'tiktok',
  'directory_site',
  'overture',
] as const satisfies readonly CrawlSourceKind[]

export const SourceDefinition = z
  .object({
    id: z.string().regex(SLUG),
    adapter: z.enum(ADAPTERS),
    /** Source kind on candidates and runs (the ingest contract's `source`). */
    candidateSource: z.enum(CANDIDATE_SOURCES),
    description: z.string().max(300).default(''),
    /** Where requests go; null for sources whose endpoint comes from the environment. */
    baseUrl: z
      .url({ protocol: /^https?$/ })
      .nullable()
      .default(null),
    /**
     * Paths this source may fetch on its host, robots.txt syntax ('*' and '$'); empty allows
     * every path robots.txt allows. A URL outside them is not routed to this source.
     */
    allowedPaths: z.array(z.string().startsWith('/')).default([]),
    /** Minimum spacing between two requests to this source's host, shared by all workers. */
    rateLimitMs: z.number().int().min(100).max(600_000),
    /**
     * respect: robots.txt decides. own_service: an endpoint the owner runs or has permission
     * to use (a self-hosted SearXNG, an API with a key), so its robots.txt does not apply.
     * dataset_download: a published dataset its provider offers for programmatic download
     * (Geofabrik extracts, Common Crawl files, Overture releases); the provider's usage policy governs access,
     * because their robots.txt is aimed at web crawlers (ADR 0038). Pages found through such
     * a source are fetched live by other sources, which respect robots.txt.
     */
    robotsPolicy: z.enum(['respect', 'own_service', 'dataset_download']).default('respect'),
    enabled: z.boolean().default(true),
    /**
     * One discovery per area, per grid cell, or per locality (search queries). It must match
     * the adapter (osm, osm_extract, commoncrawl, overture, web_page, directory: area; google_places:
     * cell; web_search, exa: locality).
     */
    granularity: z.enum(['area', 'cell', 'locality']).default('area'),
    /** Grid cell size for cell sources; null uses the area's. */
    cellSizeKm: z.number().min(0.2).max(100).nullable().default(null),
    /** A finished cell or page is due again after this many days. */
    recrawlDays: z.number().int().min(1).max(3650).default(30),
    /** Base priority of what this source discovers (0..100, higher first). */
    priority: z.number().int().min(0).max(100).default(50),
    /** Adapter settings (engine, parser, listing paths...), validated by the adapter. */
    settings: z.record(z.string(), z.unknown()).default({}),
    /**
     * probation (ADR 0048): the source's precision on the golden set is below the gate. Its
     * candidates still flow (tagged with its id as `origin`), but core neither corroborates
     * nor publishes with them, and its pages are not offered for a live refetch.
     */
    trust: z.enum(['trusted', 'probation']).default('trusted'),
  })
  .refine((s) => s.adapter !== 'directory' || s.baseUrl !== null, {
    message: 'A directory source needs a baseUrl',
    path: ['baseUrl'],
  })
export type SourceDefinition = z.infer<typeof SourceDefinition>

export const RegistryConfig = z
  .object({
    /** Hosts never fetched by the generic web source (social networks, maps, search engines). */
    blockedHosts: z.array(z.string().min(3)).default([]),
    sources: z.array(SourceDefinition).min(1),
  })
  .refine((c) => new Set(c.sources.map((s) => s.id)).size === c.sources.length, {
    message: 'Source ids must be unique',
  })
export type RegistryConfig = z.infer<typeof RegistryConfig>

export function loadRegistryConfig(json: unknown = sourcesJson): RegistryConfig {
  return RegistryConfig.parse(json)
}

/** The registry row as the store returns it: the definition plus the last run's stats. */
export type SourceRow = SourceDefinition & {
  lastRunId: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastStats: Record<string, number>
}

/** What the pipeline needs from the registry table. */
export interface SourceRegistry {
  /** Copies config definitions in (insert new, update settings, keep `enabled` and stats). */
  sync(defs: SourceDefinition[]): Promise<void>
  list(): Promise<SourceRow[]>
  /** Records a finished run on its source. */
  recordRun(
    sourceId: string,
    run: { runId: string; status: string; finishedAt: string; stats: Record<string, number> },
  ): Promise<void>
}

export function memorySourceRegistry(): SourceRegistry & { rows: Map<string, SourceRow> } {
  const rows = new Map<string, SourceRow>()
  return {
    rows,
    async sync(defs) {
      for (const d of defs) {
        const old = rows.get(d.id)
        rows.set(
          d.id,
          old
            ? { ...old, ...d, enabled: old.enabled }
            : { ...d, lastRunId: null, lastRunAt: null, lastStatus: null, lastStats: {} },
        )
      }
    },
    async list() {
      return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id))
    },
    async recordRun(id, r) {
      const row = rows.get(id)
      if (!row) return
      rows.set(id, {
        ...row,
        lastRunId: r.runId,
        lastRunAt: r.finishedAt,
        lastStatus: r.status,
        lastStats: { ...r.stats },
      })
    },
  }
}

// ---------------------------------------------------------------------------------------
// URLs

const TRACKING =
  /^(utm_[a-z]+|fbclid|gclid|gbraid|wbraid|msclkid|zarsrc|zx|ref|ref_src|_ga|mc_[a-z]+|igshid|srsltid)$/i

/**
 * The frontier's de-duplication key: lowercase scheme and host, no default port, no
 * fragment, no "www.", no tracking parameters, parameters sorted, no trailing slash (except
 * the root). Null for anything that is not an http(s) URL.
 */
export function canonicalUrl(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!u.hostname || u.username || u.password) return null
  const host = u.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '')
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)))
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : ''
  let path = u.pathname.replace(/\/{2,}/g, '/')
  if (path.length > 1) path = path.replace(/\/+$/, '')
  const port = u.port && !['80', '443'].includes(u.port) ? `:${u.port}` : ''
  return `https://${host}${port}${path}${query}`
}

export const hostOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')

const hostMatches = (host: string, pattern: string) => {
  const p = pattern.toLowerCase().replace(/^www\./, '')
  return host === p || host.endsWith(`.${p}`)
}

/** robots.txt-style path patterns as a tiny allow list. */
export function pathAllowed(patterns: string[], pathWithQuery: string): boolean {
  if (patterns.length === 0) return true
  const robots = parseRobots(
    ['User-agent: *', 'Disallow: /', ...patterns.map((p) => `Allow: ${p}`)].join('\n'),
  )
  return isAllowed(robots, 'any', pathWithQuery)
}

export type Route =
  { sourceId: string } | { skip: 'blocked_host' | 'unsupported_url' | 'outside_allowed_paths' }

/**
 * Which source fetches a URL found by discovery: a directory source when the URL is on its
 * host and inside its allowed paths, else the generic web source. Blocked hosts (social
 * networks, maps, search engines) are skipped; another worker owns social sources.
 */
export function urlRouter(
  config: Pick<RegistryConfig, 'blockedHosts'>,
  sources: Pick<SourceDefinition, 'id' | 'adapter' | 'baseUrl' | 'allowedPaths' | 'enabled'>[],
  fallback = 'web_page',
) {
  const directories = sources.filter((s) => s.adapter === 'directory' && s.baseUrl)
  return (url: string): Route => {
    const canonical = canonicalUrl(url)
    if (!canonical) return { skip: 'unsupported_url' }
    const u = new URL(canonical)
    const host = u.hostname
    if (config.blockedHosts.some((b) => hostMatches(host, b))) return { skip: 'blocked_host' }
    for (const d of directories) {
      if (!hostMatches(host, hostOf(d.baseUrl!))) continue
      if (pathAllowed(d.allowedPaths, u.pathname + u.search)) return { sourceId: d.id }
      return { skip: 'outside_allowed_paths' } // a directory's other pages: not venue pages
    }
    return { sourceId: fallback }
  }
}
export type UrlRouter = ReturnType<typeof urlRouter>
