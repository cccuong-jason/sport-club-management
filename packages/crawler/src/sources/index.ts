import type { CrawlSourceKind } from '../store'
import { googlePlacesAdapter } from './google-places'
import { osmAdapter } from './osm'
import { rulesExtractor } from '../extract/rules'
import { facebookAdapter, tiktokSourceAdapter } from '../social/adapter'
import { directorySiteAdapter } from './stubs'
import type { SourceAdapter } from './types'
import { webPageAdapter, type WebPageOptions } from './web-page'

export type SourcesConfig = {
  googlePlacesApiKey: string | undefined
  overpassUrl?: string
  webPage: WebPageOptions
}

/** Every crawlable source kind, with the real adapter or a stub. */
export function buildSources(cfg: SourcesConfig): Record<CrawlSourceKind, SourceAdapter> {
  return {
    osm: osmAdapter({ overpassUrl: cfg.overpassUrl }),
    google_places: googlePlacesAdapter({ apiKey: cfg.googlePlacesApiKey }),
    web_page: webPageAdapter(cfg.webPage),
    // Social pages load only through the social tick's browser (ADR 0033): disabled here.
    facebook_page: facebookAdapter({ browser: false, targets: [], extractor: rulesExtractor() }),
    tiktok: tiktokSourceAdapter({ browser: false, targets: [], extractor: rulesExtractor() }),
    directory_site: directorySiteAdapter(),
  }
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
export { webPageAdapter, type WebPageOptions } from './web-page'
