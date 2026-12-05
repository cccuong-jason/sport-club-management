import { candidateBuilder } from '../candidates'
import { absoluteUrl, findElement, findElements, innerText, stripScripts } from '../html'
import { normalizeVnPhone } from '../normalize/phone'
import { canonicalUrl } from '../registry'
import type { MapResult } from '../sources/types'
import { fold } from '../text'
import { asInt } from './common'
import type { SiteParser } from './types'

/*
 * datsan247.com: a booking site (no robots.txt; its football category lists 156 venues, of
 * which the first 15 are in the server-rendered HTML, the rest load client-side). Each card
 * has a name, the venue's phone and an address. The page also embeds a script with owners'
 * names, e-mails and a secret field: every <script> is removed before the page is stored, and
 * only the visible cards are read. Demo records are skipped.
 */

export const DATSAN247_EXTRACTOR = 'site-datsan247-v1'
const DEMO = /\b(?:demo|test)\b/
const FAKE_PHONES = new Set(['0123456789', '0987654321'])

export const datsan247Parser: SiteParser = {
  id: 'datsan247',
  requestsPerUnit: 1,

  sanitize: stripScripts,

  async discover(ctx, site) {
    const category = asInt(site.settings.categoryId, 1)
    const url = `${site.baseUrl.replace(/\/$/, '')}/danh-sach-san-bai/${category}`
    // The listing is the document: fetched (and stripped) by the adapter, read by map().
    const ref = { source: site.sourceId, ref: url, url }
    await ctx.checkpoint?.(null, [ref])
    return { refs: [ref], documents: [] }
  },

  map(doc, site): MapResult | null {
    const url = doc.meta.url ?? doc.meta.sourceRef
    if (doc.meta.kind !== 'html' || !/\/danh-sach-san-bai\/\d+$/.test(new URL(url).pathname)) {
      return null
    }
    const html = stripScripts(new TextDecoder().decode(doc.bytes))
    const out: MapResult = { candidates: [], followUps: [], skipped: [] }
    for (const card of findElements(html, { cls: 'listing-item' })) {
      const link = findElement(findElement(card, { cls: 'title-sin_map' }) ?? '', { tag: 'a' })
      const href = absoluteUrl(/href="([^"]+)"/.exec(link ?? '')?.[1], url)
      const name = innerText(link)
      if (!href || !name) continue
      const phoneText = innerText(findElement(card, { cls: 'map-item' }))
      const digits = phoneText.replace(/\D/g, '')
      if (DEMO.test(fold(name)) || FAKE_PHONES.has(digits)) {
        out.skipped.push('demo_record')
        continue
      }
      const location = findElements(card, { cls: 'geodir-category-location' })[0] ?? ''
      const rows = findElements(location, { cls: 'row' }).map(innerText)
      // The first row is the phone; the address row is the next one that is not a number.
      const address = rows.find((r) => r && r !== phoneText && !/^[+\d\s.()-]+$/.test(r)) ?? null
      // The list is national: a card without an address cannot be placed in any area.
      if (!address) {
        out.skipped.push('no_address')
        continue
      }
      const b = candidateBuilder({
        source: site.candidateSource,
        sourceRef: canonicalUrl(href) ?? href,
        fetchedAt: doc.meta.fetchedAt,
        evidenceKey: doc.meta.key,
        extractor: DATSAN247_EXTRACTOR,
        observedAt: doc.meta.fetchedAt,
      })
      b.add('name', name, { confidence: 0.45 })
      b.add('phone', normalizeVnPhone(phoneText), { confidence: 0.45 })
      b.add('address', address, { confidence: 0.4 })
      const { candidate, dropped } = b.build()
      for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
      if (candidate) out.candidates.push(candidate)
      else out.skipped.push('invalid_candidate')
    }
    if (out.candidates.length === 0 && out.skipped.length === 0)
      out.skipped.push('not_a_venue_page')
    return out
  },
}
