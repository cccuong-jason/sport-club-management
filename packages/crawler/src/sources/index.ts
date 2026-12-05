import { loadRegistryConfig, type SourceDefinition } from '../registry'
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
  for (const def of cfg.registry ?? loadRegistryConfig().sources) {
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
  }
  return out
}

export * from './types'
export { osmAdapter, mapOverpass, overpassQuery, OSM_EXTRACTOR } from './osm'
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
