import { pageToCandidates } from '../extract/to-candidates'
import { findElement, innerText, jsonLd } from '../html'
import { detectSports, findCourtCounts } from '../normalize/sport'
import type { MapResult } from '../sources/types'
import { provinceSlugs, walkLists } from './lists'
import { pinContradicts } from './place'
import { onlyStructured, readVenueLd } from './structured'
import type { SiteParser } from './types'
import { sportFacts } from './zidosport'

/*
 * alodatlich.com: a booking platform (permission stated by the project owner on 2 Jan 2027,
 * ADR 0089). Its robots.txt refuses AI crawlers by name, which ADR 0035 reads as "no"; this
 * source is the one exception, and robots.txt still applies to our crawler, closed paths
 * included. Listings per province, venue pages with a SportsActivityLocation. Contact numbers
 * are behind a sign-in and are never read.
 */

export const ALODATLICH_EXTRACTOR = 'site-alodatlich-v1'
const DETAIL = /^\/dia-diem\/[a-z0-9-]+$/

/** The venue's own pin in the page's data. Two different ones say nothing. */
function pin(html: string): { lat: number; lng: number } | null {
  const plain = html.replace(/\\"/g, '"')
  const found = new Set(
    [...plain.matchAll(/"lat",(\d{1,2}\.\d+),"lng",(\d{2,3}\.\d+)/g)].map((m) => `${m[1]},${m[2]}`),
  )
  const [only] = found
  if (found.size !== 1) return null
  const [lat, lng] = only!.split(',').map(Number)
  return { lat: lat!, lng: lng! }
}

/** What the page says in our own small form, so that storing it twice changes nothing. */
function facts(html: string): string {
  const kept = findElement(html, { tag: 'p', id: /^facts$/ })
  if (kept) return kept
  const at = pin(html)
  // "<name> / book <sports> / site": the middle part is what the venue takes bookings for. Read
  // from the title itself, since the site's name is what its meta tags give.
  const title = innerText(findElement(html, { tag: 'title' })).split(' \u00b7 ')
  const sports = title.length > 2 ? detectSports(title.at(-2)!) : []
  const said = jsonLd(html).find((o) => o['@type'] === 'SportsActivityLocation')?.description
  const counts = typeof said === 'string' ? [...findCourtCounts(said)] : []
  return at || sports.length ? `<p id="facts">${JSON.stringify({ at, sports, counts })}</p>` : ''
}

export const alodatlichParser: SiteParser = {
  id: 'alodatlich',
  requestsPerUnit: 15,
  sanitize: (html) =>
    onlyStructured(html, ['SportsActivityLocation', 'ItemList'], facts(html), [
      'description',
      'telephone',
      'hasMap',
    ]),

  async discover(ctx, site) {
    const slugs = provinceSlugs(site.settings.provinces, ctx.area.id)
    if (slugs.length === 0) return { refs: [], documents: [], skipped: ['area_not_listed'] }
    return walkLists(
      ctx,
      site,
      slugs.map((s) => `/${s}`),
      DETAIL,
    )
  },

  map(doc): MapResult | null {
    const url = new URL(doc.meta.url ?? doc.meta.sourceRef)
    if (doc.meta.kind !== 'html' || !DETAIL.test(url.pathname)) return null
    const html = new TextDecoder().decode(doc.bytes)
    const v = readVenueLd(html)
    const skip = (reason: string) => ({ candidates: [], followUps: [], skipped: [reason] })
    if (!v) return skip('not_a_venue_page')
    const raw = innerText(findElement(html, { tag: 'p', id: /^facts$/ }))
    const f = (raw ? JSON.parse(raw) : {}) as {
      at?: { lat: number; lng: number } | null
      sports?: string[]
      counts?: [string, number][]
    }
    const sports = f.sports ?? []
    if (sports.length === 0) return skip('no_supported_sport')
    const location = f.at ?? v.location
    if (pinContradicts(v.address ?? '', location)) return skip('pin_contradicts_address')
    const counts = new Map(f.counts ?? [])
    const venue = {
      ...v,
      phones: [],
      location,
      confidence: 0.6,
      sports: sports.map((s) => ({ ...sportFacts(s), courts: counts.get(s) ?? null })),
    }
    const page = { isVenuePage: true, postDate: null, venues: [venue] }
    return pageToCandidates(doc, page, ALODATLICH_EXTRACTOR, '')
  },
}
