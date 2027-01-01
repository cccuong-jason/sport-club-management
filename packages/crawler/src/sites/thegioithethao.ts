import type { VenueSport } from '@scm/contract'
import keywords from '../../config/keywords.vi.json'
import { candidateBuilder } from '../candidates'
import { absoluteUrl, attrOf, findElement, findElements, innerText } from '../html'
import { parseOpeningHours } from '../normalize/opening-hours'
import { detectPitchTypes } from '../normalize/pitch'
import { detectSports } from '../normalize/sport'
import { parsePriceLine, toPriceValues } from '../normalize/price'
import { canonicalUrl } from '../registry'
import type { FetchRef, MapResult } from '../sources/types'
import { alternation, fold } from '../text'
import { asInt, matchesLocality, matchesProvince } from './common'
import type { SiteParser } from './types'

/*
 * thegioithethao.vn: a sports-venue directory with a listing per sport (permission stated by
 * the project owner on 2 Jan 2027, ADR 0089; server-rendered HTML, robots.txt allows the
 * listing and detail pages). Discovery reads each sport's listing filtered by province (`city_id`, the site's own ids for the 63 former
 * provinces), page by page; detail pages hold the address, opening hours, pitches with
 * their size and amenities; photos are not read (ADR 0089). The site's own hotlines appear on every page and are not
 * venue phones, so no phone is read. Prices are usually "contact us" and are then skipped.
 */

export const THEGIOITHETHAO_EXTRACTOR = 'site-thegioithethao-v1'
export const DETAIL_PATH = /-f-[A-Za-z0-9]{5}\/?$/

const RELEVANT = new RegExp(`\\b(?:${alternation(keywords.webSearch.relevant)})\\b`)
const CONTACT_ONLY = new RegExp(`\\b(?:${alternation(keywords.contactOnly)})\\b`)

type Cursor = { category?: number; city: number; page: number }

/** The province options of the listing's filter: [site id, label]. */
export function cityOptions(html: string): { id: string; label: string }[] {
  const select = findElement(html, { tag: 'select', attr: ['name', 'city_id'] }) ?? ''
  return [...select.matchAll(/<option\b[^>]*value="(\d+)"[^>]*>([^<]*)/gi)].map((m) => ({
    id: m[1]!,
    label: innerText(m[2]),
  }))
}

export type ListingCard = {
  url: string
  name: string
  district: string | null
  province: string | null
}

/** Venue cards of a listing page (the listing's own and the site's featured cards alike). */
export function listingCards(html: string, base: string): ListingCard[] {
  const out: ListingCard[] = []
  for (const card of findElements(html, {
    cls: 'playground-item',
    attr: ['nh-playground', null],
  })) {
    const link = findElement(findElement(card, { cls: 'playground-title' }) ?? '', { tag: 'a' })
    const url = absoluteUrl(attrOf(link, 'href'), base)
    if (!url || !DETAIL_PATH.test(new URL(url).pathname)) continue
    const name = innerText(link)
    const image = attrOf(findElement(card, { tag: 'img' }), 'data-src') ?? ''
    // Featured cards mix sports, gyms included: keep ours by name or by the image folder.
    const folder = /\/(san-[a-z-]+)\//.exec(image)?.[1] ?? ''
    if (!RELEVANT.test(fold(name)) && detectSports(`${name}\n${folder}`).length === 0) continue
    const area = innerText(findElement(card, { cls: 'address' }))
      .replace(/^[^:]*:\s*/, '')
      .split(/\s+-\s+/)
    out.push({
      url,
      name,
      district: area.length > 1 ? area[0]!.trim() || null : null,
      province: area.at(-1)?.trim() || null,
    })
  }
  return [...new Map(out.map((c) => [c.url, c])).values()]
}

export const hasNextPage = (html: string, page: number) =>
  new RegExp(`[?&]page=${page + 1}(?!\\d)`).test(html)

export const thegioithethaoParser: SiteParser = {
  id: 'thegioithethao',
  requestsPerUnit: 20,

  async discover(ctx, site) {
    const ids = site.settings.categoryIds
    const categories = Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [1]
    const maxPages = asInt(site.settings.maxListPages, 40)
    const list = (category: number) =>
      `${site.baseUrl.replace(/\/$/, '')}/san-the-thao?id_categories=${category}`
    const first = await site.get(ctx.http, list(categories[0]!))
    const cities = cityOptions(first.html).filter((c) =>
      matchesProvince(c.label, ctx.area, ctx.province ?? null),
    )
    const cursor = (ctx.cursor ?? { city: 0, page: 1 }) as Cursor
    const refs = new Map<string, FetchRef>()
    let filtered = 0
    for (let k = cursor.category ?? 0; k < categories.length; k++) {
      const category = categories[k]!
      const resumed = k === (cursor.category ?? 0)
      for (let ci = resumed ? cursor.city : 0; ci < cities.length; ci++) {
        const city = cities[ci]!
        let page = resumed && ci === cursor.city ? cursor.page : 1
        let pageUrl: string | null = null
        for (; page <= maxPages; page++) {
          const url: string = pageUrl
            ? `${pageUrl.split('?')[0]}?id_categories=${category}&page=${page}`
            : `${list(category)}&city_id=${city.id}${page > 1 ? `&page=${page}` : ''}`
          const res = await site.get(ctx.http, url)
          pageUrl ??= res.url // the site redirects to its own pretty URL; keep paging on it
          const found: FetchRef[] = []
          for (const card of listingCards(res.html, res.url)) {
            if (!matchesLocality(card.district, ctx.area)) {
              filtered++
              continue
            }
            found.push({ source: site.sourceId, ref: card.url, url: card.url })
          }
          for (const f of found) refs.set(f.ref, f)
          const more = hasNextPage(res.html, page)
          await ctx.checkpoint?.(
            more
              ? { category: k, city: ci, page: page + 1 }
              : { category: k, city: ci + 1, page: 1 },
            found,
          )
          if (!more) break
        }
      }
    }
    return {
      refs: [...refs.values()],
      documents: [],
      skipped: Array<string>(filtered).fill('outside_area'),
    }
  },

  map(doc, site): MapResult | null {
    const url = doc.meta.url ?? doc.meta.sourceRef
    if (doc.meta.kind !== 'html' || !DETAIL_PATH.test(new URL(url).pathname)) return null
    const out: MapResult = { candidates: [], followUps: [], skipped: [] }
    const html = new TextDecoder().decode(doc.bytes)
    const name = innerText(findElement(html, { cls: 'playground-title-detail' }))
    if (!name) {
      out.skipped.push('not_a_venue_page')
      return out
    }
    const pitchNames = findElements(html, { cls: 'hover-name' }).map(innerText)
    const football = pitchNames.filter((p) => /\bbong da\b/.test(fold(p)))
    // The courts say which sports; a page that lists none has only its name to say it.
    const courts = new Map<string, number>()
    for (const p of pitchNames) {
      for (const s of detectSports(p)) courts.set(s, (courts.get(s) ?? 0) + 1)
    }
    const named = detectSports(name)
    const others = (pitchNames.length ? [...courts.keys()] : named).filter((s) => s !== 'football')
    const isFootball = pitchNames.length
      ? football.length > 0
      : named.includes('football') || (others.length === 0 && RELEVANT.test(fold(name)))
    if (!isFootball && others.length === 0) {
      out.skipped.push('no_supported_sport')
      return out
    }
    const info = new Map<string, string>()
    for (const item of findElements(findElement(html, { cls: 'playground-info-detail' }) ?? '', {
      cls: 'item',
    })) {
      const title = fold(innerText(findElement(item, { cls: 'title' }))).replace(/:$/, '')
      info.set(title, innerText(findElement(item, { cls: 'value' })))
    }
    const b = candidateBuilder({
      source: site.candidateSource,
      sourceRef: canonicalUrl(doc.meta.sourceRef) ?? doc.meta.sourceRef,
      fetchedAt: doc.meta.fetchedAt,
      evidenceKey: doc.meta.key,
      extractor: THEGIOITHETHAO_EXTRACTOR,
      observedAt: doc.meta.publishedAt ?? doc.meta.fetchedAt,
    })
    b.add('name', name, { confidence: 0.7 })
    const rating = findElement(html, { cls: 'product-rating' }) ?? ''
    b.add('address', innerText(findElement(rating, { cls: 'address' })) || null, {
      confidence: 0.6,
    })
    if (isFootball) {
      b.add('pitch_types', detectPitchTypes(football.join(', ')), { confidence: 0.6 })
      // The stated total counts the courts of every sport.
      const total = others.length ? undefined : /\d+/.exec(info.get('so san thi dau') ?? '')?.[0]
      const count = Number(total ?? football.length)
      if (count > 0 && count <= 200) b.add('pitch_count', count, { confidence: 0.5 })
    }
    if (others.length) {
      for (const sport of isFootball ? ['football', ...others] : others) {
        const s = sport as VenueSport
        b.add('sport', { sport: s, attr: 'offered', value: true }, { confidence: 0.6 })
        const n = s === 'football' ? 0 : (courts.get(s) ?? 0)
        if (n > 0) b.add('sport', { sport: s, attr: 'courts', value: n }, { confidence: 0.5 })
      }
    }
    const hours = info.get('gio mo cua')
    if (hours) b.add('opening_hours', parseOpeningHours(hours), { confidence: 0.5 })
    const price = info.get('gia san')
    // One price line for several sports is nobody's price.
    if (isFootball && others.length === 0 && price && !CONTACT_ONLY.test(fold(price))) {
      const line = parsePriceLine(price)
      for (const v of line ? toPriceValues(line, null) : []) b.add('price', v, { confidence: 0.4 })
    }
    const amenities = findElements(html, { cls: 'item-extend' }).map((e) => fold(innerText(e)))
    if (amenities.some((a) => /\b(?:do xe|giu xe|bai xe)\b/.test(a))) {
      b.add('parking', true, { confidence: 0.5 })
    }
    const { candidate, dropped } = b.build()
    for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
    if (candidate) out.candidates.push(candidate)
    else out.skipped.push('invalid_candidate')
    return out
  },
}
