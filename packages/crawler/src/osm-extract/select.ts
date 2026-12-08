import { pointInPolygon, type Area } from '../area'
import { boxDistanceM, type Point } from './geometry'

/*
 * Which venues of the national extract a run of one area emits (pure).
 *
 *   - Province and city areas partition the country: each venue goes to exactly one of them,
 *     so the 34 weekly runs together emit every venue once. Area boxes are approximate and
 *     overlap along borders; a point in several boxes goes to the one it lies deepest inside
 *     (relative to the box size), a point in none to the nearest box within `maxGapKm`.
 *   - A district area (a trial area inside a province) takes what lies in its polygon, or in
 *     its box when it has none; its province's run emits the same venues too.
 */

export const SELECT_POLICY = { maxGapKm: 30 } as const

type Placed = { geometry: Point }

const isProvince = (a: Area) => a.kind === 'province' || a.kind === 'city'

/** How deep a point lies inside a box: 0 at an edge, 0.5 at the centre, negative outside. */
function depth(a: Area, p: Point): number {
  const { south, west, north, east } = a.bbox
  return Math.min(
    (p.lat - south) / (north - south),
    (north - p.lat) / (north - south),
    (p.lng - west) / (east - west),
    (east - p.lng) / (east - west),
  )
}

/** The province-level area a point belongs to, or null (far outside every box). */
export function provinceOf(
  p: Point,
  areas: readonly Area[],
  maxGapKm: number = SELECT_POLICY.maxGapKm,
) {
  const provinces = areas.filter(isProvince)
  let best: Area | null = null
  let bestDepth = -Infinity
  for (const a of provinces) {
    const d = depth(a, p)
    if (d < 0) continue
    if (a.polygon && !pointInPolygon(p.lat, p.lng, a.polygon as [number, number][])) continue
    if (d > bestDepth) {
      best = a
      bestDepth = d
    }
  }
  if (best) return best
  let nearest: Area | null = null
  let nearestM = maxGapKm * 1000
  const pointBox = { south: p.lat, west: p.lng, north: p.lat, east: p.lng }
  for (const a of provinces) {
    const m = boxDistanceM(a.bbox, pointBox)
    if (m <= nearestM) {
      nearest = a
      nearestM = m
    }
  }
  return nearest
}

export function venuesForArea<V extends Placed>(
  venues: readonly V[],
  area: Area,
  areas: readonly Area[],
): V[] {
  if (isProvince(area)) return venues.filter((v) => provinceOf(v.geometry, areas)?.id === area.id)
  const { south, west, north, east } = area.bbox
  return venues.filter((v) => {
    const { lat, lng } = v.geometry
    if (area.polygon) return pointInPolygon(lat, lng, area.polygon as [number, number][])
    return lat >= south && lat <= north && lng >= west && lng <= east
  })
}

/** Venues per province-level area id (`none` for venues no province takes). */
export function countByProvince(venues: readonly Placed[], areas: readonly Area[]) {
  const out: Record<string, number> = {}
  for (const v of venues) {
    const id = provinceOf(v.geometry, areas)?.id ?? 'none'
    out[id] = (out[id] ?? 0) + 1
  }
  return out
}
