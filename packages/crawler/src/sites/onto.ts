import { pageToCandidates } from '../extract/to-candidates'
import { jsonLd } from '../html'
import { parseAddress } from '../normalize/address'
import { detectSports } from '../normalize/sport'
import type { MapResult } from '../sources/types'
import { walkLists } from './lists'
import { isVenueLd, onlyStructured, readVenueLd } from './structured'
import type { SiteParser } from './types'
import { sportFacts } from './zidosport'

/*
 * onto.vn: a booking platform (robots.txt allows /san and /field-booking/, no terms page found;
 * checked 2027-01-02, ADR 0089). One list per sport for the whole country, with addresses; a
 * venue page names its sports, pin and address. "From X an hour" is no price of any hour, so
 * no price is read.
 */

export const ONTO_EXTRACTOR = 'site-onto-v1'
const DETAIL = /^\/field-booking\/[0-9a-f-]{36}\/[^/]+$/
const LISTS = ['bong-ro', 'bong-chuyen', 'bong-ban', 'tennis', 'cau-long', 'pickleball', 'bong-da']

export const ontoParser: SiteParser = {
  id: 'onto',
  requestsPerUnit: LISTS.length,
  sanitize: (html) =>
    onlyStructured(html, ['SportsActivityLocation', 'ItemList'], '', [
      'description',
      'priceRange',
      'telephone',
    ]),

  async discover(ctx, site) {
    if (ctx.area.kind === 'district') {
      return { refs: [], documents: [], skipped: ['area_not_listed'] }
    }
    return walkLists(
      ctx,
      site,
      LISTS.map((s) => `/san/${s}`),
      DETAIL,
      ({ address }) => {
        const at = address ? parseAddress(address).provinceId : null
        return at === ctx.area.id ? null : at ? 'outside_area' : 'unplaced'
      },
    )
  },

  map(doc): MapResult | null {
    const url = new URL(doc.meta.url ?? doc.meta.sourceRef)
    if (doc.meta.kind !== 'html' || !DETAIL.test(url.pathname)) return null
    const html = new TextDecoder().decode(doc.bytes)
    const ld = jsonLd(html).find(isVenueLd)
    const v = readVenueLd(html)
    const skip = (reason: string) => ({ candidates: [], followUps: [], skipped: [reason] })
    if (!ld || !v) return skip('not_a_venue_page')
    const sports = detectSports([ld.sport].flat().join('\n'))
    if (sports.length === 0) return skip('no_supported_sport')
    // The locality and region are cut from the street line by the site, and often wrongly.
    const a = (ld.address ?? {}) as Record<string, unknown>
    const venue = {
      ...v,
      address: typeof a.streetAddress === 'string' ? a.streetAddress : v.address,
      phones: [],
      confidence: 0.55,
      sports: sports.map(sportFacts),
    }
    const page = { isVenuePage: true, postDate: null, venues: [venue] }
    return pageToCandidates(doc, page, ONTO_EXTRACTOR, '')
  },
}
