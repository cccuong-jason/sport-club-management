import {
  buildSources,
  DEFAULT_HOST_INTERVALS_MS,
  loadRegistryConfig,
  recrawlBounds,
  urlRouter,
  type RecrawlBounds,
  type RegistryConfig,
  type SourceAdapter,
  type SourceDefinition,
  type SourcesConfig,
  type UrlRouter,
} from '@scm/crawler'

/*
 * The registry rows (crawl_sources) turned into what the pipeline needs: adapters by id, the
 * router for discovered URLs, and the per-source and per-host spacing. Pure: the runtime reads
 * the rows, this decides.
 */

export type RegistryWiring = {
  sources: Record<string, SourceAdapter>
  route: UrlRouter
  recrawlDays: (sourceId: string) => number
  /** Adaptive recrawl bounds (ADR 0036): recrawl days, settings recrawlMin/MaxHours. */
  recrawlBounds: (sourceId: string) => RecrawlBounds
  /** Bare host -> registry id of directory sources (coverage labels). */
  directoryHosts: Record<string, string>
  sourceIntervalMs: (sourceId: string) => number
  /** Spacing per exact hostname for the HTTP client (`default` included). */
  hostIntervalsMs: Record<string, number>
}

const DEFAULT_RECRAWL_DAYS = 30

/** The endpoint a row sends requests to: its env variable when set, else its base URL. */
export function endpointOf(
  def: Pick<SourceDefinition, 'baseUrl' | 'settings'>,
  env: Record<string, string | undefined>,
): string | null {
  const name = def.settings.baseUrlEnv
  const fromEnv = typeof name === 'string' ? env[name] : undefined
  return fromEnv || def.baseUrl
}

/** A row's rate limit applied to its host, with and without `www.`; the slower rule wins. */
export function hostIntervals(
  rows: SourceDefinition[],
  env: Record<string, string | undefined>,
  base: Record<string, number> = DEFAULT_HOST_INTERVALS_MS,
): Record<string, number> {
  const out = { ...base }
  for (const r of rows) {
    const endpoint = endpointOf(r, env)
    if (!endpoint) continue
    let host: string
    try {
      host = new URL(endpoint).hostname.toLowerCase()
    } catch {
      continue
    }
    const bare = host.replace(/^www\./, '')
    for (const h of [bare, `www.${bare}`]) out[h] = Math.max(out[h] ?? 0, r.rateLimitMs)
  }
  return out
}

/** Directory sources by the bare host of their base URL (coverage labels, ADR 0036). */
export function directoryHosts(rows: SourceDefinition[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const r of rows) {
    if (r.candidateSource !== 'directory_site' || !r.baseUrl) continue
    try {
      out[new URL(r.baseUrl).hostname.toLowerCase().replace(/^www\./, '')] = r.id
    } catch {
      // A row's base URL is validated by the registry schema; skip anything else.
    }
  }
  return out
}

export function wireRegistry(
  rows: SourceDefinition[],
  cfg: Omit<SourcesConfig, 'registry'> & { env: Record<string, string | undefined> },
  config: Pick<RegistryConfig, 'blockedHosts'> = loadRegistryConfig(),
): RegistryWiring {
  const byId = new Map(rows.map((r) => [r.id, r]))
  return {
    sources: buildSources({ ...cfg, registry: rows }),
    route: urlRouter(config, rows),
    recrawlDays: (id) => byId.get(id)?.recrawlDays ?? DEFAULT_RECRAWL_DAYS,
    recrawlBounds: (id) => {
      const row = byId.get(id)
      return recrawlBounds(row?.recrawlDays ?? DEFAULT_RECRAWL_DAYS, row?.settings ?? {})
    },
    directoryHosts: directoryHosts(rows),
    sourceIntervalMs: (id) => byId.get(id)?.rateLimitMs ?? DEFAULT_HOST_INTERVALS_MS.default!,
    hostIntervalsMs: hostIntervals(rows, cfg.env),
  }
}
