import type { ExtractedVenue, VenueExtras } from '../extract/types'
import { attrOf, jsonLd, pageTitle } from '../html'

/*
 * Sites that publish schema.org data for their venues. `onlyStructured` keeps the title, the
 * JSON-LD of the wanted types and bare links, so a page's coaches, owners and reviewers never
 * reach storage; `readVenueLd` reads a SportsActivityLocation.
 */

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Properties of a venue that are about people, or about others' opinions of it. */
const PERSONAL = ['aggregateRating', 'review', 'reviews', 'employee', 'founder', 'member', 'image']

const typesOf = (o: Record<string, unknown>) => [o['@type']].flat().map(String)

/** A venue, also when the site gives it a second type. */
export const isVenueLd = (o: Record<string, unknown>) =>
  typesOf(o).includes('SportsActivityLocation')

/** `keep` is markup of ours to store along; `drop` names more properties to leave out. */
export function onlyStructured(
  html: string,
  types: readonly string[],
  keep = '',
  drop: readonly string[] = [],
): string {
  const out = new Set([...PERSONAL, ...drop])
  const clean = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(clean)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([k]) => !out.has(k))
              .map(([k, x]) => [k, clean(x)]),
          )
        : v
  const blocks = jsonLd(html)
    .filter((o) => typesOf(o).some((t) => types.includes(t)))
    .map(clean)
    .map((o) => JSON.stringify(o).replace(/</g, '\\u003c'))
    .map((s) => `<script type="application/ld+json">${s}</script>`)
  const links = new Set(
    [...html.matchAll(/<a\b[^>]*>/gi)]
      .map((m) => attrOf(m[0], 'href'))
      .filter((h): h is string => !!h && /^(?:\/(?!\/)|https?:)/.test(h)),
  )
  const anchors = [...links].map((h) => `<a href="${escape(h)}"></a>`)
  return [
    `<html><head><title>${escape(pageTitle(html) ?? '')}</title>`,
    ...blocks,
    '</head><body>',
    keep,
    ...anchors,
    '</body></html>',
  ].join('\n')
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number.parseFloat(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** One range for the whole week, else null: a partial week is not "opening hours". */
function weekHours(spec: unknown): string | null {
  const rows = (Array.isArray(spec) ? spec : spec ? [spec] : []) as Record<string, unknown>[]
  const days = new Set<string>()
  const ranges = new Set<string>()
  for (const r of rows) {
    for (const d of Array.isArray(r.dayOfWeek) ? r.dayOfWeek : [r.dayOfWeek]) {
      days.add(String(d).replace(/^.*\//, ''))
    }
    ranges.add(`${str(r.opens) ?? ''} - ${str(r.closes) ?? ''}`)
  }
  const [range] = ranges
  const whole = ranges.size === 1 && DAYS.every((d) => days.has(d))
  return whole && /^\d\d:\d\d - \d\d:\d\d$/.test(range!) ? range! : null
}

export function readVenueLd(html: string): (ExtractedVenue & VenueExtras) | null {
  const o = jsonLd(html).find(isVenueLd)
  const name = str(o?.name)
  if (!o || !name) return null
  const a = o.address as Record<string, unknown> | string | undefined
  const address =
    typeof a === 'object' && a
      ? [a.streetAddress, a.addressLocality, a.addressRegion].map(str).filter(Boolean).join(', ')
      : str(a)
  const geo = (o.geo ?? {}) as Record<string, unknown>
  const lat = num(geo.latitude)
  const lng = num(geo.longitude)
  const phone = str(o.telephone)
  return {
    name,
    address: address || null,
    phones: phone ? [phone] : [],
    zalo: [],
    website: null,
    prices: [],
    openingHours: weekHours(o.openingHoursSpecification),
    pitchTypes: [],
    pitchCount: null,
    surface: null,
    lighting: null,
    parking: null,
    statusNotice: null,
    confidence: 0.5,
    // 0,0 is an empty form field, not a place.
    location: lat && lng ? { lat, lng } : null,
  }
}
