import { join } from 'node:path'
import type { Area } from '../area'
import { commonCrawlAdapter } from '../commoncrawl/adapter'
import type { FetchLike } from '../http'
import type { ApiMeter } from '../meter'
import { memoryItemLedger, type SourceItemLedger } from '../items'
import { osmExtractAdapter, OsmExtractSettings } from '../osm-extract/adapter'
import { extractProvider, type ExtractProvider } from '../osm-extract/extract'
import { wardBoundaries, wardShapesFor } from '../osm-extract/ward-boundaries'
import { overtureAdapter, OvertureSettings } from '../overture/adapter'
import { overtureProvider, type OvertureProvider } from '../overture/provider'
import { loadWards } from '../wards'
import { hostOf, loadRegistryConfig, urlRouter, type SourceDefinition } from '../registry'
import { exaAdapter } from '../search/exa'
import { webSearchAdapter } from '../search/web-search'
import type { CrawlSourceKind } from '../store'
import { directoryAdapter } from './directory'
import { googlePlacesAdapter } from './google-places'
import { osmAdapter } from './osm'
import { rulesExtractor } from '../extract/rules'
import { facebookAdapter, tiktokSourceAdapter } from '../social/adapter'
import { directorySiteAdapter, stubAdapter } from './stubs'
import type { SourceAdapter } from './types'
import { webPageAdapter, type WebPageOptions } from './web-page'

export type SourcesConfig = {
  googlePlacesApiKey: string | undefined
  overpassUrl?: string
  webPage: WebPageOptions
  /** Registry rows (from crawl_sources; config/sources.json by default). */
  registry?: SourceDefinition[]
  /** Environment for endpoints a row names by variable (SEARXNG_URL). */
  env?: Record<string, string | undefined>
  /** Dataset sources (osm_extract, commoncrawl, overture): without it they are not configured. */
  datasets?: DatasetsConfig
  /** Exa (ADR 0058): without a key and a meter it is not configured. */
  exa?: { apiKey: string | undefined; meter: ApiMeter | null }
}

export type DatasetsConfig = {
  /** Where downloaded datasets and scans live (CRAWL_CACHE_DIR); null: not configured. */
  cacheDir: string | null
  /** Plain fetch for whole-file downloads (the extract, cluster.idx). */
  fetch: FetchLike
  userAgent: string
  /** What each dataset source saw last time, per area (not_seen diffs). */
  ledger?: SourceItemLedger
  areas: readonly Area[]
  /** Hosts nobody fetches (registry blockedHosts). */
  blockedHosts?: readonly string[]
  sleep?: (ms: number) => Promise<void>
}

const providers = new WeakMap<DatasetsConfig, Map<string, ExtractProvider>>()

/**
 * The extract provider of an osm_extract row, one per datasets config and row: the adapter and
 * the worker's weekly job share it (and its parsed extract).
 */
export function osmExtractProviderFor(
  def: SourceDefinition,
  ds: DatasetsConfig,
): ExtractProvider | null {
  if (!ds.cacheDir || !def.baseUrl) return null
  const byId = providers.get(ds) ?? new Map<string, ExtractProvider>()
  providers.set(ds, byId)
  const known = byId.get(def.id)
  if (known) return known
  const settings = OsmExtractSettings.parse(def.settings)
  const provider = extractProvider({
    url: def.baseUrl,
    cacheDir: join(ds.cacheDir, def.id),
    fetch: ds.fetch,
    userAgent: ds.userAgent,
    minCheckHours: settings.minCheckHours,
    cluster: { joinDistanceM: settings.joinDistanceM, centreMarginM: 10 },
  })
  byId.set(def.id, provider)
  return provider
}

const overtureProviders = new WeakMap<DatasetsConfig, Map<string, OvertureProvider>>()

/**
 * The provider of an overture row, shared by the adapter and the monthly job. The ward outlines
 * come from the osm_extract row's folder: without that download the source cannot run.
 */
export function overtureProviderFor(
  def: SourceDefinition,
  ds: DatasetsConfig,
  rows: readonly SourceDefinition[],
): OvertureProvider | null {
  const osm = rows.find((r) => r.adapter === 'osm_extract')
  if (!ds.cacheDir || !def.baseUrl || !osm) return null
  const byId = overtureProviders.get(ds) ?? new Map<string, OvertureProvider>()
  overtureProviders.set(ds, byId)
  const known = byId.get(def.id)
  if (known) return known
  const extractDir = join(ds.cacheDir, osm.id)
  const provider = overtureProvider({
    catalogUrl: def.baseUrl,
    cacheDir: join(ds.cacheDir, def.id),
    fetch: ds.fetch,
    userAgent: ds.userAgent,
    minCheckHours: OvertureSettings.parse(def.settings).minCheckHours,
    blockedHosts: ds.blockedHosts,
    boundaries: async () => {
      const { units } = loadWards()
      const shapes = await wardShapesFor(extractDir, { units, areas: ds.areas })
      return shapes ? wardBoundaries(shapes, units) : null
    },
  })
  byId.set(def.id, provider)
  return provider
}

/** A registry row's switch and cell size on top of an adapter. */
function fromRow(adapter: SourceAdapter, def: SourceDefinition): SourceAdapter {
  return {
    ...adapter,
    id: def.id,
    cellSizeKm: def.cellSizeKm,
    availability: () =>
      def.enabled ? adapter.availability() : { enabled: false, code: 'source_disabled' },
  }
}

/**
 * The row's trust on its adapter (ADR 0048). A source on probation offers no live refetch:
 * its finds would only spend other hosts' politeness budget on pages that do not count.
 */
function withTrust(adapter: SourceAdapter, def: SourceDefinition): SourceAdapter {
  if (def.trust !== 'probation') return { ...adapter, trust: def.trust }
  const { followUpsAfterExtract: _dropped, ...rest } = adapter
  return { ...rest, trust: 'probation' }
}

/**
 * Every source by registry id: the built-in kinds (always present, so runs started with a
 * bare kind keep working) and each registry row with its adapter.
 */
export function buildSources(cfg: SourcesConfig): Record<string, SourceAdapter> {
  const out: Record<string, SourceAdapter> = {
    osm: osmAdapter({ overpassUrl: cfg.overpassUrl }),
    google_places: googlePlacesAdapter({ apiKey: cfg.googlePlacesApiKey }),
    web_page: webPageAdapter(cfg.webPage),
    // Social pages load only through the social tick's browser (ADR 0033): disabled here.
    facebook_page: {
      ...facebookAdapter({ browser: false, targets: [], extractor: rulesExtractor() }),
      id: 'facebook_page',
    },
    tiktok: {
      ...tiktokSourceAdapter({ browser: false, targets: [], extractor: rulesExtractor() }),
      id: 'tiktok',
    },
    directory_site: directorySiteAdapter(),
  }
  const robots = { respectRobots: cfg.webPage.respectRobots, robotsAgent: cfg.webPage.robotsAgent }
  const rows = cfg.registry ?? loadRegistryConfig().sources
  const ds: DatasetsConfig = cfg.datasets ?? {
    cacheDir: null,
    fetch: (url, init) => fetch(url, init),
    userAgent: robots.robotsAgent,
    areas: [],
  }
  const ledger = ds.ledger ?? memoryItemLedger()
  // An archived page of a directory site is read by that site's parser.
  const route = urlRouter({ blockedHosts: [...(ds.blockedHosts ?? [])] }, rows)
  const parserFor = (url: string): SourceAdapter | null => {
    const r = route(url)
    if (!('sourceId' in r)) return null
    const a = out[r.sourceId]
    return a && rows.some((d) => d.id === r.sourceId && d.adapter === 'directory') ? a : null
  }
  for (const def of rows) {
    switch (def.adapter) {
      case 'osm':
        out[def.id] = fromRow(
          osmAdapter({ overpassUrl: cfg.overpassUrl ?? def.baseUrl ?? undefined }),
          def,
        )
        break
      case 'google_places':
        out[def.id] = fromRow(googlePlacesAdapter({ apiKey: cfg.googlePlacesApiKey }), def)
        break
      case 'web_page':
        out[def.id] = fromRow(webPageAdapter(cfg.webPage, def.id), def)
        break
      case 'web_search':
        out[def.id] = webSearchAdapter(def, { ...robots, env: cfg.env ?? {} })
        break
      case 'directory':
        out[def.id] = directoryAdapter(def, robots)
        break
      case 'osm_extract':
        out[def.id] = osmExtractAdapter(def, {
          provider: osmExtractProviderFor(def, ds),
          ledger,
          areas: ds.areas,
        })
        break
      case 'overture':
        out[def.id] = overtureAdapter(def, { provider: overtureProviderFor(def, ds, rows), ledger })
        break
      case 'commoncrawl':
        out[def.id] = commonCrawlAdapter(def, {
          // The adapter keeps its files under `commoncrawl/` (scans, captures).
          cacheDir: ds.cacheDir,
          fetch: ds.fetch,
          userAgent: ds.userAgent,
          areas: ds.areas,
          blockedHosts: ds.blockedHosts ?? [],
          route,
          parserFor,
          sleep: ds.sleep,
        })
        break
      case 'exa':
        out[def.id] = exaAdapter(def, {
          ...robots,
          apiKey: cfg.exa?.apiKey,
          meter: cfg.exa?.meter ?? null,
          excludeHosts: [
            ...(ds.blockedHosts ?? loadRegistryConfig().blockedHosts),
            // Their own parsers read these.
            ...rows.flatMap((d) =>
              d.adapter === 'directory' && d.baseUrl ? [hostOf(d.baseUrl)] : [],
            ),
          ],
        })
        break
      case 'stub':
        // A row for a built-in kind (facebook_page, tiktok) adds the operator's switch to it.
        out[def.id] =
          out[def.id]?.kind === def.candidateSource
            ? fromRow(out[def.id]!, def)
            : stubAdapter(def.candidateSource as CrawlSourceKind, def.id)
        break
    }
    // The row documents how the adapter splits work; a mismatch is a configuration error.
    if (out[def.id]!.granularity !== def.granularity) {
      throw new Error(
        `Source ${def.id}: granularity ${def.granularity}, but its adapter works per ${out[def.id]!.granularity}`,
      )
    }
    out[def.id] = withTrust(out[def.id]!, def)
  }
  return out
}

export * from './types'
export {
  osmAdapter,
  mapOverpass,
  overpassQuery,
  OSM_EXTRACTOR,
  addOsmTagObservations,
  osmAddress,
} from './osm'
export {
  googlePlacesAdapter,
  mapPlaceDetails,
  placesOpeningHours,
  sanitizePlaceDetails,
  PLACES_EXTRACTOR,
} from './google-places'
export { webPageAdapter, fetchPage, robotsGate, type WebPageOptions } from './web-page'
export { directoryAdapter, type DirectoryOptions } from './directory'
export { stubAdapter } from './stubs'
