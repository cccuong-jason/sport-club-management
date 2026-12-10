import { AreaSlug, ProvinceId } from '@scm/contract'
import { wardSlugOf } from './slug'

/*
 * Which province and ward a venue page belongs to (ADR 0043). Core does not parse
 * addresses: the worker injects an AreaClassifier built on the crawler's parser (like the
 * coverage classifier, ADR 0036). The classifier names a current ward (ADR 0046) from an
 * address in the two-level form of July 2025, from an OpenStreetMap outline holding a precise
 * pin, or from the 2025 resolutions' mapping of a former ward (ADR 0047), and only in the
 * province it placed the venue in; core trusts that and only normalizes.
 */

/** How the ward was found: the address names it, an OSM outline holds the pin, the mapping. */
export type WardBasis = 'address' | 'boundary' | 'mapping'
export const WARD_BASES: readonly WardBasis[] = ['address', 'boundary', 'mapping']

export type AreaPlacement = {
  provinceId: ProvinceId
  basis: 'address' | 'location'
  /** The ward or commune as the address writes it, without its marker; null when none. */
  ward: string | null
  /**
   * The ward's slug when the classifier knows better than the name (ADR 0046: two units of a
   * province whose names fold alike get their GSO code appended). Default: from `ward`.
   */
  wardSlug?: string | null
  /** Default 'address'. */
  wardBasis?: WardBasis
}

export type AreaClassifier = {
  /**
   * Changes when the classifier would answer differently for the same input (new outlines, a
   * new mapping): every venue is placed again once. Absent: only changed inputs are placed.
   */
  readonly version?: string
  placeOf(input: {
    address: string | null
    location: {
      lat: number
      lng: number
      /** Radius of the pin's uncertainty in metres, when known. */
      accuracyM?: number | null
      /** isPreciseLocation: a house- or street-level pin (a pin may not place a ward otherwise). */
      precise?: boolean
    } | null
  }): AreaPlacement | null
}

export type PlacementColumns = {
  provinceId: string | null
  provinceBasis: 'address' | 'location' | null
  wardSlug: string | null
  wardName: string | null
  wardBasis: WardBasis | null
}

export const UNPLACED: PlacementColumns = {
  provinceId: null,
  provinceBasis: null,
  wardSlug: null,
  wardName: null,
  wardBasis: null,
}

/** Normalizes a classifier answer into the venue_pages columns (bad answers become unplaced). */
export function placementColumns(p: AreaPlacement | null): PlacementColumns {
  if (!p || !ProvinceId.safeParse(p.provinceId).success) return UNPLACED
  const name = p.ward?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? ''
  const given = p.wardSlug ? AreaSlug.safeParse(p.wardSlug) : null
  const slug = name ? (given?.success ? given.data : wardSlugOf(name)) : null
  return {
    provinceId: p.provinceId,
    provinceBasis: p.basis,
    wardSlug: slug,
    wardName: slug ? name : null,
    wardBasis: slug
      ? p.wardBasis && WARD_BASES.includes(p.wardBasis)
        ? p.wardBasis
        : 'address'
      : null,
  }
}

/**
 * One display name per ward: the spelling most of its venues use (ties: the smallest, so the
 * choice does not depend on row order). Key: `<province>/<ward slug>`.
 */
export function wardDisplayNames(
  rows: readonly { provinceId: string; wardSlug: string; wardName: string }[],
): Map<string, string> {
  const counts = new Map<string, Map<string, number>>()
  for (const r of rows) {
    const key = `${r.provinceId}/${r.wardSlug}`
    const m = counts.get(key) ?? new Map<string, number>()
    m.set(r.wardName, (m.get(r.wardName) ?? 0) + 1)
    counts.set(key, m)
  }
  const out = new Map<string, string>()
  for (const [key, m] of counts) {
    const best = [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!
    out.set(key, best[0])
  }
  return out
}

/** Great-circle distance in km (areas compare centroids). */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)))
}
