import addressVocab from '../../config/address.vi.json'
import { candidateBuilder } from '../candidates'
import { absoluteUrl, attrOf, findElement, findElements, htmlToText, innerText } from '../html'
import { labelledFields } from '../extract/labels'
import { findVnPhones, normalizeVnPhone } from '../normalize/phone'
import { parseOpeningHours } from '../normalize/opening-hours'
import { detectPitchTypes } from '../normalize/pitch'
import { parsePriceLine, toPriceValues } from '../normalize/price'
import { canonicalUrl } from '../registry'
import type { FetchRef, MapResult } from '../sources/types'
import { fold } from '../text'
import { asString, placeKey, provinceNames } from './common'
import type { SiteParser } from './types'

/*
 * toplist.vn: editorial "top N" lists, a few of them about football pitches per city (robots.txt
 * is empty, so everything is allowed). Each list item has a name, a call button with the
 * venue's number, and labelled lines for address, phone and opening hours; prices appear in
 * prose. Articles are undated and addresses use the pre-2025 units, so confidence is low and
 * the observation date is the fetch date.
 */

export const TOPLIST_EXTRACTOR = 'site-toplist-v1'
const ARTICLE = /^\/top-list\/([a-z0-9-]+)-(\d+)\.htm$/

const slugOf = (s: string) => placeKey(s).replace(/\s+/g, '-')

/** Slug fragments that tie an article to the area's province ("tphcm", "can-tho"). */
function areaSlugs(areaId: string, names: string[]): string[] {
  const aliases = (addressVocab.provinceAliases as Record<string, string[]>)[areaId] ?? []
  return [...new Set([...names, ...aliases].map(slugOf).filter((s) => s.length >= 3))]
}

export function articleLinks(html: string, base: string): { url: string; slug: string }[] {
  const out = new Map<string, { url: string; slug: string }>()
  for (const m of html.matchAll(/href="(\/top-list\/[^"#?]+)"/g)) {
    const path = m[1]!
    const a = ARTICLE.exec(path)
    const url = absoluteUrl(path, base)
    if (a && url) out.set(url, { url, slug: a[1]! })
  }
  return [...out.values()]
}

export const toplistParser: SiteParser = {
  id: 'toplist',
  requestsPerUnit: 1,

  async discover(ctx, site) {
    const tag = asString(site.settings.tagPath, '/top-lists/')
    const pattern = new RegExp(asString(site.settings.articlePattern, '(?:^|-)san-(?:bong|co)'))
    const res = await site.get(ctx.http, absoluteUrl(tag, site.baseUrl)!)
    const provinceId = ctx.area.kind === 'district' ? ctx.area.province : ctx.area.id
    const slugs = areaSlugs(provinceId ?? '', provinceNames(ctx.area, ctx.province ?? null))
    const refs: FetchRef[] = []
    const skipped: string[] = []
    for (const a of articleLinks(res.html, res.url)) {
      if (!pattern.test(a.slug)) continue
      if (!slugs.some((s) => `-${a.slug}-`.includes(`-${s}-`))) {
        skipped.push('outside_area')
        continue
      }
      refs.push({ source: site.sourceId, ref: a.url, url: a.url })
    }
    await ctx.checkpoint?.(null, refs)
    return { refs, documents: [], skipped }
  },

  map(doc, site): MapResult | null {
    const url = doc.meta.url ?? doc.meta.sourceRef
    if (doc.meta.kind !== 'html' || !ARTICLE.test(new URL(url).pathname)) return null
    const html = new TextDecoder().decode(doc.bytes)
    const out: MapResult = { candidates: [], followUps: [], skipped: [] }
    const items = findElements(html, { tag: 'li', id: /^li-data-\d+$/ })
    if (items.length === 0) out.skipped.push('not_a_venue_page')
    const article = canonicalUrl(doc.meta.sourceRef) ?? doc.meta.sourceRef
    for (const item of items) {
      const id = /li-data-(\d+)/.exec(attrOf(item, 'id') ?? '')![1]!
      const name = innerText(findElement(item, { tag: 'h3', cls: 'media-heading' }))
      if (!name) {
        out.skipped.push('unnamed')
        continue
      }
      const text = htmlToText(item)
      const f = labelledFields(text)
      const b = candidateBuilder({
        source: site.candidateSource,
        sourceRef: `${article}#item-${id}`,
        fetchedAt: doc.meta.fetchedAt,
        evidenceKey: doc.meta.key,
        extractor: TOPLIST_EXTRACTOR,
        observedAt: doc.meta.publishedAt ?? doc.meta.fetchedAt,
      })
      b.add('name', name, { confidence: 0.5 })
      b.add('address', f.address[0] ?? null, { confidence: 0.45 })
      const phones = new Set<string>()
      for (const m of item.matchAll(/href="tel:([^"]+)"/g)) {
        const n = normalizeVnPhone(m[1]!)
        if (n) phones.add(n)
      }
      for (const p of f.phone) for (const n of findVnPhones(p)) phones.add(n)
      for (const p of phones) b.add('phone', p, { confidence: 0.45 })
      const hours = f.hours[0]
      if (hours) b.add('opening_hours', parseOpeningHours(hours), { confidence: 0.35 })
      b.add('pitch_types', detectPitchTypes(text), { confidence: 0.35 })
      for (const line of text.split('\n')) {
        const p = parsePriceLine(line)
        if (!p || p.amount.implicitThousands) continue
        for (const v of toPriceValues(p, null)) b.add('price', v, { confidence: 0.25 })
      }
      const photo = attrOf(
        findElement(item, { tag: 'img', attr: ['large_src', null] }),
        'large_src',
      )
      if (photo && /^https:\/\//.test(photo)) b.add('photo', photo, { confidence: 0.3 })
      if (/\b(?:co nhan tao)\b/.test(fold(text))) {
        b.add('surface', 'artificial_grass', { confidence: 0.35 })
      }
      const { candidate, dropped } = b.build()
      for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
      if (candidate) out.candidates.push(candidate)
      else out.skipped.push('invalid_candidate')
    }
    return out
  },
}
