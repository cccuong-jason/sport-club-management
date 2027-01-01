import { pageTitle } from '../html'
import { pageToCandidates } from '../extract/to-candidates'
import { detectSports } from '../normalize/sport'
import type { MapResult } from '../sources/types'
import { placeKey } from './common'
import { walkLists } from './lists'
import { onlyStructured, readVenueLd } from './structured'
import type { SiteParser } from './types'

/*
 * zidosport.com: a multi-sport directory and booking site (robots.txt allows /vi/venues, the
 * terms say nothing about crawling; checked 2026-12-23, ADR 0058). Listings per sport and
 * province carry an ItemList, venue pages a SportsActivityLocation with address, position,
 * phone and hours. The site calls most entries unverified, so confidence is modest. Pages also
 * show coaches and reviews: only the structured data is kept (sanitize), nothing about people.
 */

export const ZIDOSPORT_EXTRACTOR = 'site-zidosport-v1'
const DETAIL = /^\/vi\/venues\/[^/]+\.html$/
/** The site's sport slugs that are ours too (it also lists gyms, yoga, billiards...). */
const SPORT_SLUGS = ['badminton', 'pickleball', 'tennis', 'table_tennis', 'football']

export const zidosportParser: SiteParser = {
  id: 'zidosport',
  requestsPerUnit: 30,
  sanitize: (html) => onlyStructured(html, ['SportsActivityLocation', 'ItemList']),

  async discover(ctx, site) {
    // The provinces the site has listings for: our area id -> its slug (its areas sitemap).
    const slugs = (site.settings.areas ?? {}) as Record<string, string>
    const provinceId = ctx.area.kind === 'district' ? ctx.area.province : ctx.area.id
    const slug = provinceId ? slugs[provinceId] : undefined
    if (!slug) return { refs: [], documents: [], skipped: ['area_not_listed'] }
    const places =
      ctx.area.kind === 'district'
        ? ctx.area.localities.map((l) => `${slug}/${placeKey(l).replace(/\s+/g, '-')}`)
        : [slug]
    const lists = SPORT_SLUGS.flatMap((s) => places.map((p) => `/vi/venues/${s}/${p}`))
    return walkLists(ctx, site, lists, DETAIL)
  },

  map(doc): MapResult | null {
    const url = new URL(doc.meta.url ?? doc.meta.sourceRef)
    if (doc.meta.kind !== 'html' || !DETAIL.test(url.pathname)) return null
    const html = new TextDecoder().decode(doc.bytes)
    const v = readVenueLd(html)
    // "<name> - <sports> at <district>, <province> | site": the title names every sport.
    const sports = detectSports(`${v?.name ?? ''}\n${pageTitle(html) ?? ''}`)
    if (!v || sports.length === 0) {
      return {
        candidates: [],
        followUps: [],
        skipped: [v ? 'no_supported_sport' : 'not_a_venue_page'],
      }
    }
    const venue = { ...v, confidence: 0.55, sports: sports.map((sport) => sportFacts(sport)) }
    const page = { isVenuePage: true, postDate: null, venues: [venue] }
    return pageToCandidates(doc, page, ZIDOSPORT_EXTRACTOR, '')
  },
}

export const sportFacts = (sport: string) => ({
  sport,
  courts: null,
  surface: null,
  cover: null,
  hours: null,
  pitchSizes: [],
  prices: [],
})
