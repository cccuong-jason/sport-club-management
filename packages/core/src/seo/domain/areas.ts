import type { PitchType } from '@scm/contract'
import type { SeoPageRules } from './config'
import { areaDigest } from './digest'
import { wardDisplayNames } from './placement'
import { areaNoindexReasons } from './trust'

/*
 * Area pages from placed venues (ADR 0043): one aggregate per province with venues and one
 * per ward. Pure, so the numbers are tested without a database; seo_pages_refresh feeds it
 * every live, placed venue and stores the result in seo_areas.
 */

export type AreaVenueInput = {
  venueId: string
  provinceId: string
  wardSlug: string | null
  wardName: string | null
  indexable: boolean
  /** The venue page digest: a venue's change changes its areas' digests. */
  digest: string
  location: { lat: number; lng: number } | null
  /** Pitch sizes from displayed, non-conflicting pitch_types and price facts. */
  pitchTypes: ReadonlySet<PitchType>
  /** The venue's lowest per-hour price (displayed, non-conflicting), and whether it is verified. */
  hourPrice: { amountVnd: number; verified: boolean } | null
}

export type AreaAggregate = {
  provinceId: string
  wardSlug: string
  kind: 'province' | 'ward'
  wardName: string
  venueCount: number
  indexableVenueCount: number
  pitches5: number
  pitches7: number
  pitches11: number
  pitchesOther: number
  priceMinVnd: number | null
  priceMaxVnd: number | null
  priceVenues: number
  priceVerifiedVenues: number
  centroidLat: number | null
  centroidLng: number | null
  indexable: boolean
  digest: string
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * The price range is the spread of the venues' lowest per-hour prices ("from X to Y an
 * hour"): one odd slot of one venue cannot stretch it. Ward names: the most common spelling.
 */
export function aggregateAreas(
  venues: readonly AreaVenueInput[],
  rules: SeoPageRules,
): AreaAggregate[] {
  const names = wardDisplayNames(
    venues.flatMap((v) =>
      v.wardSlug && v.wardName
        ? [{ provinceId: v.provinceId, wardSlug: v.wardSlug, wardName: v.wardName }]
        : [],
    ),
  )
  const groups = new Map<string, { provinceId: string; wardSlug: string; list: AreaVenueInput[] }>()
  const add = (provinceId: string, wardSlug: string, v: AreaVenueInput) => {
    const key = `${provinceId}/${wardSlug}`
    const g = groups.get(key) ?? { provinceId, wardSlug, list: [] }
    g.list.push(v)
    groups.set(key, g)
  }
  for (const v of venues) {
    add(v.provinceId, '', v)
    if (v.wardSlug) add(v.provinceId, v.wardSlug, v)
  }
  const out: AreaAggregate[] = []
  for (const g of groups.values()) {
    const l = g.list
    const count = (t: PitchType) => l.filter((v) => v.pitchTypes.has(t)).length
    const prices = l.flatMap((v) => (v.hourPrice ? [v.hourPrice] : []))
    const pins = l.flatMap((v) => (v.location ? [v.location] : []))
    const indexableVenueCount = l.filter((v) => v.indexable).length
    const kind = g.wardSlug ? 'ward' : 'province'
    const numbers = {
      venueCount: l.length,
      indexableVenueCount,
      pitches5: count('5'),
      pitches7: count('7'),
      pitches11: count('11'),
      pitchesOther: count('other'),
      // reduce, not Math.min(...): a large province would overflow the argument list.
      priceMinVnd: prices.length
        ? prices.reduce((m, p) => Math.min(m, p.amountVnd), Infinity)
        : null,
      priceMaxVnd: prices.length
        ? prices.reduce((m, p) => Math.max(m, p.amountVnd), -Infinity)
        : null,
      priceVenues: prices.length,
      priceVerifiedVenues: prices.filter((p) => p.verified).length,
      centroidLat: pins.length ? round6(pins.reduce((s, p) => s + p.lat, 0) / pins.length) : null,
      centroidLng: pins.length ? round6(pins.reduce((s, p) => s + p.lng, 0) / pins.length) : null,
    }
    const wardName = g.wardSlug ? (names.get(`${g.provinceId}/${g.wardSlug}`) ?? g.wardSlug) : ''
    out.push({
      provinceId: g.provinceId,
      wardSlug: g.wardSlug,
      kind,
      wardName,
      ...numbers,
      indexable: areaNoindexReasons({ indexableVenues: indexableVenueCount }, rules).length === 0,
      digest: areaDigest({
        numbers: { ...numbers, wardName },
        venues: l.map((v) => ({ id: v.venueId, digest: v.digest })),
      }),
    })
  }
  return out.sort(
    (a, b) =>
      (a.provinceId < b.provinceId ? -1 : a.provinceId > b.provinceId ? 1 : 0) ||
      (a.wardSlug < b.wardSlug ? -1 : a.wardSlug > b.wardSlug ? 1 : 0),
  )
}
