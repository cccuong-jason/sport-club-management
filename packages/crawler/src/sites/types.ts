import type { Area } from '../area'
import type { Http } from '../http'
import type { DiscoverContext, DiscoverResult, MapResult, StoredDocument } from '../sources/types'
import type { CrawlSourceKind } from '../store'

/*
 * A directory site's parser: how to list its venue pages for an area, and how to read one
 * page into candidates without a model. The directory adapter (sources/directory.ts) does the
 * polite fetching; the registry row (config/sources.json) names the parser and its settings.
 */

export type SiteContext = {
  /** Registry id of the source using this parser. */
  sourceId: string
  candidateSource: CrawlSourceKind
  baseUrl: string
  settings: Record<string, unknown>
  /** GET a page politely (robots.txt, rate limit, size cap); returns its HTML and final URL. */
  get(http: Http, url: string): Promise<{ html: string; url: string }>
}

export interface SiteParser {
  readonly id: string
  /** Rough requests per area discovery, for spreading jobs. */
  readonly requestsPerUnit?: number
  discover(ctx: DiscoverContext, site: SiteContext): Promise<DiscoverResult>
  /** Reads a stored page of this site; null when the page kind is not one it reads. */
  map(doc: StoredDocument, site: SiteContext): MapResult | null
  /** Removes what must never be stored (scripts carrying personal data). */
  sanitize?(html: string): string
}

export type { Area }
