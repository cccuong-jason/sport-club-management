import { jsonLd, pageTitle } from '../html'
import { isCrawlError } from '../errors'
import { pageToCandidates } from '../extract/to-candidates'
import { detectSports } from '../normalize/sport'
import type { FetchRef, MapResult } from '../sources/types'
import { asInt, placeKey } from './common'
import { hasNextPage } from './thegioithethao'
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

type Cursor = { list: number; page: number }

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
    const maxPages = asInt(site.settings.maxListPages, 40)
    const start = (ctx.cursor ?? { list: 0, page: 1 }) as Cursor
    const refs: FetchRef[] = []
    for (let i = start.list; i < lists.length; i++) {
      for (let page = i === start.list ? start.page : 1; page <= maxPages; page++) {
        const url = `${site.baseUrl.replace(/\/$/, '')}${lists[i]}${page > 1 ? `?page=${page}` : ''}`
        let res: { html: string; url: string }
        try {
          res = await site.get(ctx.http, url)
        } catch (e) {
          if (isCrawlError(e) && e.code === 'not_found') break // no venue of this sport here
          throw e
        }
        const found = listed(res.html).map((u) => ({ source: site.sourceId, ref: u, url: u }))
        refs.push(...found)
        const more = found.length > 0 && hasNextPage(res.html, page)
        await ctx.checkpoint?.(more ? { list: i, page: page + 1 } : { list: i + 1, page: 1 }, found)
        if (!more) break
      }
    }
    return { refs, documents: [] }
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

function listed(html: string): string[] {
  const urls = jsonLd(html)
    .filter((o) => o['@type'] === 'ItemList' && Array.isArray(o.itemListElement))
    .flatMap((o) => o.itemListElement as { url?: unknown }[])
    .map((i) => i.url)
    .filter((u): u is string => typeof u === 'string' && URL.canParse(u))
  return [...new Set(urls)].filter((u) => DETAIL.test(new URL(u).pathname))
}
