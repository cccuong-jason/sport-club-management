import { loadAreas } from '../area'
import { pageToCandidates } from '../extract/to-candidates'
import { findElement, innerText, jsonLd } from '../html'
import { detectSports } from '../normalize/sport'
import type { MapResult } from '../sources/types'
import { placeKey } from './common'
import { provinceSlugs, walkLists } from './lists'
import { pinContradicts, statedProvince, withProvince } from './place'
import { onlyStructured, readVenueLd } from './structured'
import type { SiteParser } from './types'
import { sportFacts } from './zidosport'

/*
 * sporta.vn: a venue directory of every province (permission stated by the project owner on
 * 2 Jan 2027, ADR 0089). Listings per former province, venue pages with a SportsActivityLocation.
 *
 * - The page says a phone number is shown after signing in, yet the description repeats it. It
 *   is not ours to take: the description is dropped and only the sports it names are kept.
 * - A district name that several provinces share is filed under one of them, so such a page's
 *   province is not read; its map pin places it. Without a pin it is skipped.
 */

export const SPORTA_EXTRACTOR = 'site-sporta-v1'
const DETAIL = /^\/san\/[a-z0-9-]+$/
/**
 * Spots the site gives to three or more unrelated venues (84 pages on 2 Jan 2027, up to 17 on
 * one spot): a default, not where the venue is. To 4 decimals, about 11 m.
 */
const DEFAULT_PINS = new Set([
  '21.0245,105.8412',
  '10.7820,106.6931',
  '20.4737,106.0229',
  '21.0295,105.7914',
  '10.7984,106.6647',
  '16.0678,108.2208',
  '21.0041,105.8056',
  '10.7789,106.6492',
  '16.0119,108.2396',
  '10.8620,106.7842',
  '10.8486,106.7721',
  '21.0392,105.8663',
  '10.8492,106.6502',
  '16.0483,108.2126',
])
/** The site's value for "nobody said". */
const DEFAULT_HOURS = '05:00-24:00'

let shared: Set<string> | null = null
/** District names of two or more of today's provinces. */
function isShared(locality: string): boolean {
  if (!shared) {
    const seen = new Map<string, Set<string>>()
    for (const a of loadAreas()) {
      if (a.kind === 'district') continue
      for (const l of a.localities) {
        const k = placeKey(l)
        seen.set(k, (seen.get(k) ?? new Set()).add(a.id))
      }
    }
    shared = new Set([...seen].filter(([, ids]) => ids.size > 1).map(([k]) => k))
  }
  return shared.has(placeKey(locality))
}

export const sportaParser: SiteParser = {
  id: 'sporta',
  requestsPerUnit: 15,
  sanitize(html) {
    const kept = innerText(findElement(html, { tag: 'p', id: /^sports$/ }))
    const said = jsonLd(html).find((o) => o['@type'] === 'SportsActivityLocation')?.description
    const sports = kept || (typeof said === 'string' ? detectSports(said).join(' ') : '')
    return onlyStructured(
      html,
      ['SportsActivityLocation', 'ItemList'],
      sports ? `<p id="sports">${sports}</p>` : '',
      ['description', 'telephone'],
    )
  },

  async discover(ctx, site) {
    const slugs = provinceSlugs(site.settings.provinces, ctx.area.id)
    if (slugs.length === 0) return { refs: [], documents: [], skipped: ['area_not_listed'] }
    const lists = slugs.map((s) => `/san-the-thao/${s}`)
    // Districts of other provinces filed under one that shares the name.
    const shared = (site.settings.sharedDistricts ?? {}) as Record<string, string>
    for (const [name, path] of Object.entries(shared)) {
      const here = ctx.area.localities.some((l) => placeKey(l) === name)
      if (here && !lists.some((l) => path.startsWith(`${l}/`))) lists.push(path)
    }
    return walkLists(ctx, site, lists, DETAIL)
  },

  map(doc): MapResult | null {
    const url = new URL(doc.meta.url ?? doc.meta.sourceRef)
    if (doc.meta.kind !== 'html' || !DETAIL.test(url.pathname)) return null
    const html = new TextDecoder().decode(doc.bytes)
    const ld = jsonLd(html).find((o) => o['@type'] === 'SportsActivityLocation')
    const v = readVenueLd(html)
    const skip = (reason: string) => ({ candidates: [], followUps: [], skipped: [reason] })
    if (!ld || !v) return skip('not_a_venue_page')
    const said = innerText(findElement(html, { tag: 'p', id: /^sports$/ })).replace(/_/g, ' ')
    // The description also names what is next door, so it only speaks when the name does not.
    const named = detectSports(v.name)
    const sports = named.length ? named : detectSports(said)
    if (sports.length === 0) return skip('no_supported_sport')
    const a = (ld.address ?? {}) as Record<string, unknown>
    const locality = typeof a.addressLocality === 'string' ? a.addressLocality : ''
    // Street lines often hold the whole present address, then the former units in brackets.
    const street = typeof a.streetAddress === 'string' ? a.streetAddress : ''
    const whole = street.replace(/\s*\([^()]*\)\s*$/, '')
    const at = v.location
    const isDefault = at && DEFAULT_PINS.has(`${at.lat.toFixed(4)},${at.lng.toFixed(4)}`)
    const location = isDefault ? null : at
    let address = v.address
    if (statedProvince(whole)) address = whole
    else if (locality && isShared(locality)) {
      address = [street, locality].filter(Boolean).join(', ')
    }
    // Without a pin only a province by name places a venue: district names repeat.
    if (!location && !statedProvince(address ?? '')) return skip('ambiguous_district')
    if (pinContradicts(address ?? '', location)) return skip('pin_contradicts_address')
    address = withProvince(address ?? '', location)
    const hours = typeof ld.openingHours === 'string' ? ld.openingHours : ''
    const range = /^Mo-Su (\d\d:\d\d-\d\d:\d\d)$/.exec(hours)?.[1]
    const venue = {
      ...v,
      address,
      location,
      phones: [],
      openingHours: range && range !== DEFAULT_HOURS ? range.replace('-', ' - ') : null,
      confidence: 0.55,
      sports: sports.map(sportFacts),
    }
    const page = { isVenuePage: true, postDate: null, venues: [venue] }
    return pageToCandidates(doc, page, SPORTA_EXTRACTOR, '')
  },
}
