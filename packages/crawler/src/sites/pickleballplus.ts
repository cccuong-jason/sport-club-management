import { absoluteUrl, findElement, findElements, innerText } from '../html'
import { pageToCandidates } from '../extract/to-candidates'
import type { ExtractedVenue } from '../extract/types'
import { normalizeCover } from '../normalize/sport'
import type { FetchRef, MapResult } from '../sources/types'
import { fold } from '../text'
import { asInt, matchesProvince } from './common'
import { onlyStructured, readVenueLd } from './structured'
import { hasNextPage } from './thegioithethao'
import type { SiteParser } from './types'
import { sportFacts } from './zidosport'

/*
 * pickleballplus.vn: a pickleball booking site (robots.txt allows the search and venue pages, no
 * terms page was found; checked 2026-12-23, ADR 0058). Listings per former province; a venue page has the
 * address, the phone, the number of courts and a price table per group of days with a rate for
 * fixed bookings and one for walk-ins. Only the walk-in rate is a price anyone can pay. Owner
 * names, reviews and the booking form are dropped before storage.
 */

export const PICKLEBALLPLUS_EXTRACTOR = 'site-pickleballplus-v1'
const DETAIL = /^\/san-tap\/\d+$/
const PROVINCE = /^\/tim-kiem-san\/([a-z0-9-]+)-it\d+$/

type Cursor = { list: number; page: number }

const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"#?]+)/g)].map((m) => m[1]!)

/** Price cards (a line of days over a table), the services and the count: facts of the venue. */
function facts(html: string): string {
  const cards = findElements(html, { cls: 'card' }).filter((c) => c.includes('<table'))
  const services = findElement(html, { tag: 'section', id: /^hinh-anh$/ }) ?? ''
  const count = /(\d{1,3})\s+so luong san\b/.exec(fold(innerText(html)).replace(/\s+/g, ' '))?.[1]
  const plain = services ? `<section id="hinh-anh">${innerText(services)}</section>` : ''
  return [...cards, plain, count ? `<p id="courts">${count}</p>` : ''].join('\n')
}

function priceRows(html: string): ExtractedVenue['prices'] {
  const out: ExtractedVenue['prices'] = []
  for (const card of findElements(html, { cls: 'card' })) {
    const table = findElement(card, { tag: 'table' })
    if (!table) continue
    const days = innerText(card.slice(0, card.indexOf('<table'))).replace(/^[^:]*:\s*/, '')
    const heads = findElements(table, { tag: 'th' }).map((h) => fold(innerText(h)))
    const time = heads.findIndex((h) => h.includes('khung gio'))
    const walkIn = heads.findIndex((h) => h.includes('vang lai'))
    if (time < 0 || walkIn < 0) continue
    for (const tr of findElements(table, { tag: 'tr' })) {
      const cells = findElements(tr, { tag: 'td' }).map(innerText)
      const amount = cells[walkIn]
      if (!amount || !/\d/.test(amount)) continue
      const range = cells[time] ?? ''
      out.push({ text: `${days} ${range} ${amount}`, pitch: null, days, time: range, amount })
    }
  }
  return out
}

export const pickleballplusParser: SiteParser = {
  id: 'pickleballplus',
  requestsPerUnit: 5,
  sanitize: (html) => onlyStructured(html, ['SportsActivityLocation'], facts(html)),

  async discover(ctx, site) {
    const root = await site.get(ctx.http, absoluteUrl('/tim-kiem-san', site.baseUrl)!)
    const lists = [...new Set(hrefs(root.html))].filter((h) => {
      const slug = PROVINCE.exec(h)?.[1]
      return slug && matchesProvince(slug.replace(/-/g, ' '), ctx.area, ctx.province ?? null)
    })
    if (lists.length === 0) return { refs: [], documents: [], skipped: ['area_not_listed'] }
    const maxPages = asInt(site.settings.maxListPages, 40)
    const start = (ctx.cursor ?? { list: 0, page: 1 }) as Cursor
    const refs: FetchRef[] = []
    for (let i = start.list; i < lists.length; i++) {
      for (let page = i === start.list ? start.page : 1; page <= maxPages; page++) {
        const url = `${absoluteUrl(lists[i], site.baseUrl)}${page > 1 ? `?page=${page}` : ''}`
        const res = await site.get(ctx.http, url)
        const found = [...new Set(hrefs(res.html))]
          .filter((h) => DETAIL.test(h))
          .map((h) => absoluteUrl(h, site.baseUrl)!)
          .map((u) => ({ source: site.sourceId, ref: u, url: u }))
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
    if (!v) return { candidates: [], followUps: [], skipped: ['not_a_venue_page'] }
    const services = innerText(findElement(html, { tag: 'section', id: /^hinh-anh$/ }))
    const count = Number(innerText(findElement(html, { tag: 'p', id: /^courts$/ })))
    const venue = {
      ...v,
      parking: /\b(?:de xe|giu xe|bai xe)\b/.test(fold(services)) ? true : null,
      confidence: 0.6,
      sports: [
        {
          ...sportFacts('pickleball'),
          courts: count > 0 ? count : null,
          cover: normalizeCover(services) ? services : null,
          prices: priceRows(html),
        },
      ],
    }
    const page = { isVenuePage: true, postDate: null, venues: [venue] }
    return pageToCandidates(doc, page, PICKLEBALLPLUS_EXTRACTOR, '')
  },
}
