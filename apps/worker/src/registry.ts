import {
  buildSources,
  DEFAULT_HOST_INTERVALS_MS,
  loadRegistryConfig,
  urlRouter,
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
    sourceIntervalMs: (id) => byId.get(id)?.rateLimitMs ?? DEFAULT_HOST_INTERVALS_MS.default!,
    hostIntervalsMs: hostIntervals(rows, cfg.env),
  }
}
