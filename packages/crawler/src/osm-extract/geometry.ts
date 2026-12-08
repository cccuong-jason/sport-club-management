/*
 * Small planar geometry for OSM objects (pure). Pitches are tens of metres across, so an
 * equirectangular projection around the object's first point is exact enough: the error is
 * far below the accuracy of the mapping itself.
 */

export type Point = { lat: number; lng: number }
export type Box = { south: number; west: number; north: number; east: number }

/** Where an object is: a representative point, its box and, for closed rings, its area. */
export type Geometry = Point & { bbox: Box; areaM2: number | null }

export const M_PER_DEG_LAT = 111_320

const mPerDegLng = (lat: number) => M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)

export function boxOf(points: readonly Point[]): Box {
  let south = Infinity
  let west = Infinity
  let north = -Infinity
  let east = -Infinity
  for (const p of points) {
    if (p.lat < south) south = p.lat
    if (p.lat > north) north = p.lat
    if (p.lng < west) west = p.lng
    if (p.lng > east) east = p.lng
  }
  return { south, west, north, east }
}

const round7 = (v: number) => Math.round(v * 1e7) / 1e7

/**
 * A way's geometry. A closed ring (first point = last, 4+ points) gets its area-weighted
 * centroid and area; an open line or a degenerate ring gets the mean of its points.
 * Null without points.
 */
export function ringGeometry(points: readonly Point[]): Geometry | null {
  if (points.length === 0) return null
  const bbox = boxOf(points)
  const first = points[0]!
  const last = points[points.length - 1]!
  const closed = points.length >= 4 && first.lat === last.lat && first.lng === last.lng
  if (closed) {
    const kx = mPerDegLng(first.lat)
    let a2 = 0
    let cx = 0
    let cy = 0
    for (let i = 0; i < points.length - 1; i++) {
      const x0 = (points[i]!.lng - first.lng) * kx
      const y0 = (points[i]!.lat - first.lat) * M_PER_DEG_LAT
      const x1 = (points[i + 1]!.lng - first.lng) * kx
      const y1 = (points[i + 1]!.lat - first.lat) * M_PER_DEG_LAT
      const cross = x0 * y1 - x1 * y0
      a2 += cross
      cx += (x0 + x1) * cross
      cy += (y0 + y1) * cross
    }
    if (Math.abs(a2) > 1e-6) {
      return {
        lat: round7(first.lat + cy / (3 * a2) / M_PER_DEG_LAT),
        lng: round7(first.lng + cx / (3 * a2) / kx),
        bbox,
        areaM2: Math.round(Math.abs(a2) / 2),
      }
    }
  }
  // Open line, or a ring with no area: the mean of distinct points.
  const pts = closed ? points.slice(0, -1) : points
  const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length
  const lng = pts.reduce((s, p) => s + p.lng, 0) / pts.length
  return { lat: round7(lat), lng: round7(lng), bbox, areaM2: null }
}

/**
 * Several parts as one object (a multipolygon's outer ways, a cluster of pitches): the
 * area-weighted centroid of the parts with an area (else the mean of all parts), the union
 * box, and the summed area when every part has one.
 */
export function combine(parts: readonly Geometry[]): Geometry | null {
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]!
  const bbox = boxOf(
    parts.flatMap((p) => [
      { lat: p.bbox.south, lng: p.bbox.west },
      { lat: p.bbox.north, lng: p.bbox.east },
    ]),
  )
  const sized = parts.filter((p) => p.areaM2 !== null && p.areaM2 > 0)
  const total = sized.reduce((s, p) => s + p.areaM2!, 0)
  const [lat, lng] =
    total > 0
      ? [
          sized.reduce((s, p) => s + p.lat * p.areaM2!, 0) / total,
          sized.reduce((s, p) => s + p.lng * p.areaM2!, 0) / total,
        ]
      : [
          parts.reduce((s, p) => s + p.lat, 0) / parts.length,
          parts.reduce((s, p) => s + p.lng, 0) / parts.length,
        ]
  return {
    lat: round7(lat),
    lng: round7(lng),
    bbox,
    areaM2: sized.length === parts.length ? total : null,
  }
}

/** Shortest distance between two boxes in metres (0 when they touch or overlap). */
export function boxDistanceM(a: Box, b: Box): number {
  const dLat = Math.max(0, a.south - b.north, b.south - a.north)
  const dLng = Math.max(0, a.west - b.east, b.west - a.east)
  const midLat = (Math.max(a.south, b.south) + Math.min(a.north, b.north)) / 2
  const y = dLat * M_PER_DEG_LAT
  const x = dLng * mPerDegLng(midLat)
  return Math.hypot(x, y)
}

/** Point inside a box widened by `marginM` metres. */
export function boxContains(box: Box, p: Point, marginM = 0): boolean {
  const dLat = marginM / M_PER_DEG_LAT
  const dLng = marginM / mPerDegLng((box.south + box.north) / 2)
  return (
    p.lat >= box.south - dLat &&
    p.lat <= box.north + dLat &&
    p.lng >= box.west - dLng &&
    p.lng <= box.east + dLng
  )
}

export const boxAreaM2 = (b: Box) =>
  (b.north - b.south) * M_PER_DEG_LAT * (b.east - b.west) * mPerDegLng((b.south + b.north) / 2)

/** Half the diagonal of a box in metres: how far its centre can be from any of its points. */
export function boxRadiusM(b: Box): number {
  const h = (b.north - b.south) * M_PER_DEG_LAT
  const w = (b.east - b.west) * mPerDegLng((b.south + b.north) / 2)
  return Math.hypot(h, w) / 2
}
