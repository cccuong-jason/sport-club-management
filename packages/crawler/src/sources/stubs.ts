import { CrawlError } from '../errors'
import type { CrawlSourceKind } from '../store'
import type { SourceAdapter } from './types'

/*
 * Sources that exist in the contract but are not crawled yet. Each needs its
 * own decision before any code: what is allowed, how it is accessed, and what
 * personal data it carries.
 *
 * TODO(ADR): facebook_page - venue pages post prices and closures, but
 *   scraping violates Meta's terms; options are the Graph API with page
 *   tokens (owner consent) or owner-submitted links. Decide in an ADR.
 * TODO(ADR): tiktok - short videos with price boards; only the official
 *   Research/Display APIs are acceptable; needs an ADR on access and on
 *   keeping creators' personal data out.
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

export const facebookPageAdapter = () => stub('facebook_page')
export const tiktokAdapter = () => stub('tiktok')
export const directorySiteAdapter = () => stub('directory_site')
