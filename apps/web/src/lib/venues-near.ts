import { distanceKm, type Point } from './distance'
import { boxAround, boxCentre, type MapBox } from './map-box'

/*
 * Venues near a player whom the server cannot place (ADR 0055, 0062). The browser asks for a box
 * around the cell of a fixed grid the player stands in; everybody in that cell asks for the same
 * box, so its centre says nothing about any of them. Distances, order and the cut are worked out
 * here, on the device. Pure and isomorphic.
 */

/** The search radius and how many venues the page lists. */
export const VENUES_NEAR = { radiusKm: 5, limit: 50 } as const

/** Grid cells, about 2.2 km a side. */
const CELL_DEG = 0.02
/** From a cell's centre to its corner, rounded up. */
export const CELL_REACH_KM = 1.6
/** `radiusKm` in degrees of latitude, rounded up. */
const RADIUS_DEG = 0.046

const cellCentre = (v: number) => (Math.floor(v / CELL_DEG) + 0.5) * CELL_DEG

/** What to ask the server for: every venue within the radius of anywhere in the player's cell. */
export const areaBox = (at: Point): MapBox =>
  boxAround({ lat: cellCentre(at.lat), lng: cellCentre(at.lng) }, CELL_DEG / 2 + RADIUS_DEG)

/** True for a box `areaBox` makes; the server answers no other, so none can be finer. */
export function isAreaBox(b: MapBox): boolean {
  const own = areaBox(boxCentre(b))
  return (['minLat', 'minLng', 'maxLat', 'maxLng'] as const).every((k) => own[k] === b[k])
}

/**
 * Whether venues read so far, nearest to the box's centre first, are sure to hold the nearest
 * `limit` within the radius for a player anywhere in the cell.
 */
export function readEnough(kmFromCentre: readonly number[]): boolean {
  const last = kmFromCentre.at(-1)
  if (last === undefined) return false
  const full = kmFromCentre[VENUES_NEAR.limit - 1]
  return (
    last > VENUES_NEAR.radiusKm + CELL_REACH_KM ||
    (full !== undefined && last > full + 2 * CELL_REACH_KM)
  )
}

/** The venues within the radius of `from`, nearest first, each with its distance. */
export function nearest<T extends { at: Point }>(
  from: Point,
  venues: readonly T[],
): (T & { km: number })[] {
  return venues
    .map((v) => ({ ...v, km: distanceKm(from, v.at) }))
    .filter((v) => v.km <= VENUES_NEAR.radiusKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, VENUES_NEAR.limit)
}
