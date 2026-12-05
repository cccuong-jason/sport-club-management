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
 * TODO(ADR): directory_site - local listing sites; per-site terms and
 *   robots.txt; an ADR should list approved sites and a per-site parser.
 */

function stub(kind: CrawlSourceKind): SourceAdapter {
  const fail = () => Promise.reject(new CrawlError('source_not_implemented', false))
  return {
    kind,
    granularity: 'area',
    availability: () => ({ enabled: false, code: 'source_not_implemented' }),
    discover: fail,
    fetch: fail,
    map: () => null,
  }
}

export const directorySiteAdapter = () => stub('directory_site')
