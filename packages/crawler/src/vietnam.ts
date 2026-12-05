import { z } from 'zod'
import type { VenueCandidate } from '@scm/contract'
import boundaryJson from '../config/vietnam-boundary.json'
import type { BBox } from './area'

/*
 * The crawl scope is Vietnam only. The outline (config/vietnam-boundary.json, Natural Earth
 * 1:10m, public domain) is simplified, so a point within `toleranceKm` of it counts as inside;
 * small inhabited islands the outline omits are circles, and the two archipelagos Vietnam
 * administers are boxes. Pure and dependency-free: a few thousand vertices, ray casting.
 */

const LatLngPoint = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])

export const VietnamBoundary = z.object({
  toleranceKm: z.number().min(0).max(20),
  polygons: z.array(z.array(LatLngPoint).min(3)).min(1),
  islands: z.array(
    z.object({
      name: z.string(),
      lat: z.number(),
      lng: z.number(),
      radiusKm: z.number().positive(),
    }),
  ),
  archipelagos: z.array(
    z.object({
      name: z.string(),
      bbox: z.object({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
    }),
  ),
})
export type VietnamBoundary = z.infer<typeof VietnamBoundary>

type Ring = { points: [number, number][]; box: BBox }

const EARTH_KM = 6371

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

function ringOf(points: [number, number][]): Ring {
  const lats = points.map((p) => p[0])
  const lngs = points.map((p) => p[1])
  return {
    points,
    box: {
      south: Math.min(...lats),
      north: Math.max(...lats),
      west: Math.min(...lngs),
      east: Math.max(...lngs),
    },
  }
}

function inRing(lat: number, lng: number, ring: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]!
    const [yj, xj] = ring[j]!
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Distance in km from a point to a segment, on a local equirectangular projection. */
function segmentKm(lat: number, lng: number, a: [number, number], b: [number, number]): number {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180)
  const ky = 110.574
  const [ax, ay] = [(a[1] - lng) * kx, (a[0] - lat) * ky]
  const [bx, by] = [(b[1] - lng) * kx, (b[0] - lat) * ky]
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len))
  return Math.hypot(ax + t * dx, ay + t * dy)
}

const inBox = (lat: number, lng: number, b: BBox, padDeg = 0) =>
  lat >= b.south - padDeg &&
  lat <= b.north + padDeg &&
  lng >= b.west - padDeg &&
  lng <= b.east + padDeg

export type VietnamScope = {
  /** True when the point is in Vietnam (outline within tolerance, an island, an archipelago). */
  contains(lat: number, lng: number): boolean
  /** Distance in km to the nearest outline edge (0 inside a ring). */
  distanceKm(lat: number, lng: number): number
  /** True when any part of the box may be in Vietnam (grid cells outside are dropped). */
  touches(b: BBox): boolean
  /** The outline's bounding box. */
  readonly bbox: BBox
}

/** Builds the scope from boundary data (the config file by default). */
export function vietnamScope(data: unknown = boundaryJson): VietnamScope {
  const b = VietnamBoundary.parse(data)
  const rings = b.polygons.map((p) => ringOf(p as [number, number][]))
  const tolDeg = b.toleranceKm / 100 // a degree is at least ~100 km here, so this pads enough
  const bbox: BBox = {
    south: Math.min(...rings.map((r) => r.box.south)),
    north: Math.max(...rings.map((r) => r.box.north)),
    west: Math.min(...rings.map((r) => r.box.west)),
    east: Math.max(...rings.map((r) => r.box.east)),
  }

  function distanceKm(lat: number, lng: number): number {
    let best = Infinity
    for (const r of rings) {
      if (inRing(lat, lng, r.points)) return 0
      for (let i = 0, j = r.points.length - 1; i < r.points.length; j = i++) {
        best = Math.min(best, segmentKm(lat, lng, r.points[j]!, r.points[i]!))
      }
    }
    return best
  }

  function contains(lat: number, lng: number): boolean {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
    if (b.archipelagos.some((a) => inBox(lat, lng, a.bbox))) return true
    if (b.islands.some((i) => haversineKm(lat, lng, i.lat, i.lng) <= i.radiusKm)) return true
    if (!inBox(lat, lng, bbox, tolDeg)) return false
    for (const r of rings) {
      if (inBox(lat, lng, r.box) && inRing(lat, lng, r.points)) return true
    }
    // Near a ring's box: the coast and the simplified outline can be off by about a km.
    for (const r of rings) {
      if (!inBox(lat, lng, r.box, tolDeg)) continue
      for (let i = 0, j = r.points.length - 1; i < r.points.length; j = i++) {
        if (segmentKm(lat, lng, r.points[j]!, r.points[i]!) <= b.toleranceKm) return true
      }
    }
    return false
  }

  function touches(box: BBox): boolean {
    const corners: [number, number][] = [
      [box.south, box.west],
      [box.south, box.east],
      [box.north, box.west],
      [box.north, box.east],
      [(box.south + box.north) / 2, (box.west + box.east) / 2],
    ]
    if (corners.some(([la, ln]) => contains(la, ln))) return true
    const overlaps = (o: BBox) =>
      o.south <= box.north && o.north >= box.south && o.west <= box.east && o.east >= box.west
    if (b.archipelagos.some((a) => overlaps(a.bbox))) return true
    if (b.islands.some((i) => inBox(i.lat, i.lng, box))) return true
    // A ring vertex inside the box (a coastline or border crossing the cell).
    return rings.some((r) => overlaps(r.box) && r.points.some(([la, ln]) => inBox(la, ln, box)))
  }

  return { contains, distanceKm, touches, bbox }
}

let shared: VietnamScope | null = null
/** The scope from config, built once. */
export function defaultVietnamScope(): VietnamScope {
  shared ??= vietnamScope()
  return shared
}

export type GateResult = { ok: true } | { ok: false; reason: GateReason }
export type GateReason = 'outside_vietnam' | 'foreign_phone_only' | 'outside_area'

/**
 * The scope gate for one candidate. A location outside Vietnam drops it
 * (`outside_vietnam`). Without a location, phone numbers that are all foreign drop it
 * (`foreign_phone_only`). Anything else passes: an unknown place is for the venue truth
 * service to resolve, not a reason to guess.
 */
export function vietnamGate(
  candidate: VenueCandidate,
  scope: VietnamScope = defaultVietnamScope(),
): GateResult {
  const locations = candidate.observations.filter((o) => o.field === 'location')
  if (locations.length) {
    const inside = locations.some((o) => {
      const v = o.value as { lat: number; lng: number }
      return scope.contains(v.lat, v.lng)
    })
    return inside ? { ok: true } : { ok: false, reason: 'outside_vietnam' }
  }
  const phones = candidate.observations
    .filter((o) => o.field === 'phone' || o.field === 'zalo')
    .map((o) => String(o.value))
  if (phones.length && phones.every((p) => !p.startsWith('+84'))) {
    return { ok: false, reason: 'foreign_phone_only' }
  }
  return { ok: true }
}
