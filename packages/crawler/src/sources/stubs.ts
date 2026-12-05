import { CrawlError } from '../errors'
import type { CrawlSourceKind } from '../store'
import type { SourceAdapter } from './types'

/*
 * Sources that exist in the contract but are not crawled yet. Each needs its
 * own decision before any code: what is allowed, how it is accessed, and what
 * personal data it carries.
 *
 * facebook_page and tiktok are social sources read through a headless browser
 * (ADR 0033, src/social).
 * directory_site: decided in ADR 0035; approved sites are registry rows with the `directory`
 *   adapter and a per-site parser (src/sites). This stub only remains for a run started with
 *   the bare kind.
 */

export function stubAdapter(kind: CrawlSourceKind, id: string = kind): SourceAdapter {
  const fail = () => Promise.reject(new CrawlError('source_not_implemented', false))
  return {
    id,
    kind,
    granularity: 'area',
    availability: () => ({ enabled: false, code: 'source_not_implemented' }),
    discover: fail,
    fetch: fail,
    map: () => null,
  }
}

export const directorySiteAdapter = () => stubAdapter('directory_site')
