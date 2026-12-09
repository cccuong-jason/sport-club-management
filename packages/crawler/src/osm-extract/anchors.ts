import { M_PER_DEG_LAT, type Box, type Geometry, type Point } from './geometry'
import type { OsmTags } from './tags'

/*
 * Anchors for venues nobody named (ADR 0040, pure). 81% of the football venues in the OSM
 * extract are unnamed pitches. They are still venues; what they lack is something to call
 * them. Instead of inventing a name, the venue gets a generated label that points at named
 * things around it, read from the same extract (no network):
 *
 *   street    the nearest named road within `streetM` of the venue's box;
 *   landmark  the nearest named school, temple, market, park, station... within `landmarkM`;
 *   locality  the nearest named village, hamlet, quarter or town within `localityM`.
 *
 * parse.ts collects these objects while it reads the extract and keeps only those within
 * reach of a football object; nearestAnchors() picks the best of each kind for one venue.
 * Ties go to the smaller distance, then the name, then the OSM ref, so the result does not
 * depend on the order of the input.
 */

export type AnchorKind = 'street' | 'landmark' | 'locality'

/** A named road (its points in order) or a named area's outline. */
export type NamedLine = { ref: string; name: string; points: Point[] }
export type NamedPoint = { ref: string; name: string; lat: number; lng: number }

export type AnchorContext = {
  streets: NamedLine[]
  landmarks: NamedPoint[]
  localities: NamedPoint[]
}

export type VenueAnchor = { kind: AnchorKind; ref: string; name: string; distanceM: number }

export type VenueAnchors = {
  street: VenueAnchor | null
  landmark: VenueAnchor | null
  locality: VenueAnchor | null
}

export type AnchorOptions = { streetM: number; landmarkM: number; localityM: number }

export const DEFAULT_ANCHOR_OPTIONS: AnchorOptions = {
  streetM: 150,
  landmarkM: 300,
  localityM: 3000,
}

/** Roads people name a place by. Motorways (no address on them) and tracks are left out. */
export const STREET_HIGHWAYS: ReadonlySet<string> = new Set([
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'pedestrian',
  'service',
  'road',
])

/** Landmarks: stable, public, recognisable. No shops or cafes (they come and go). */
const LANDMARK_VALUES: Readonly<Record<string, ReadonlySet<string> | '*'>> = {
  amenity: new Set([
    'school',
    'college',
    'university',
    'kindergarten',
    'hospital',
    'clinic',
    'place_of_worship',
    'marketplace',
    'townhall',
    'community_centre',
    'police',
    'post_office',
    'library',
    'fuel',
    'bus_station',
    'fire_station',
    'courthouse',
  ]),
  leisure: new Set(['park', 'stadium', 'water_park']),
  tourism: new Set(['attraction', 'museum', 'zoo', 'theme_park']),
  historic: '*',
  railway: new Set(['station', 'halt']),
  public_transport: new Set(['station']),
  office: new Set(['government']),
}

export const LOCALITY_PLACES: ReadonlySet<string> = new Set([
  'city',
  'town',
  'suburb',
  'quarter',
  'neighbourhood',
  'village',
  'hamlet',
  'isolated_dwelling',
])

/** The name an anchor is shown by: the Vietnamese name when tagged, else the name. */
export function anchorName(tags: OsmTags): string | null {
  const n = (tags.name ?? tags['name:vi'] ?? '').trim().replace(/\s+/g, ' ')
  return n.length >= 2 && n.length <= 120 ? n : null
}

/** What a named OSM object can anchor, from its tags (null: nothing). */
export function anchorKindOf(tags: OsmTags): AnchorKind | null {
  if (!anchorName(tags)) return null
  // A football pitch or centre is a venue, never an anchor for another one.
  if (tags.leisure === 'pitch' || tags.leisure === 'sports_centre') return null
  if (tags.highway && STREET_HIGHWAYS.has(tags.highway)) return 'street'
  for (const [key, values] of Object.entries(LANDMARK_VALUES)) {
    const v = tags[key]
    if (v && (values === '*' || values.has(v))) return 'landmark'
  }
  if (tags.place && LOCALITY_PLACES.has(tags.place)) return 'locality'
  return null
}

// ---- distances in a local plane around a latitude -----------------------------------------

type XY = { x: number; y: number }

function planeAt(lat: number) {
  const kx = M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)
  return (p: Point): XY => ({ x: p.lng * kx, y: p.lat * M_PER_DEG_LAT })
}

function pointSegmentM(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function pointRectM(p: XY, lo: XY, hi: XY): number {
  const dx = Math.max(lo.x - p.x, 0, p.x - hi.x)
  const dy = Math.max(lo.y - p.y, 0, p.y - hi.y)
  return Math.hypot(dx, dy)
}

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

function segmentsCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/** Distance in metres between a box and a segment (0 when they touch). */
export function boxSegmentM(box: Box, a: Point, b: Point): number {
  const plane = planeAt((box.south + box.north) / 2)
  const lo = plane({ lat: box.south, lng: box.west })
  const hi = plane({ lat: box.north, lng: box.east })
  const pa = plane(a)
  const pb = plane(b)
  const corners = [lo, { x: hi.x, y: lo.y }, hi, { x: lo.x, y: hi.y }]
  if (pointRectM(pa, lo, hi) === 0 || pointRectM(pb, lo, hi) === 0) return 0
  for (let i = 0; i < 4; i++) {
    if (segmentsCross(pa, pb, corners[i]!, corners[(i + 1) % 4]!)) return 0
  }
  return Math.min(
    pointRectM(pa, lo, hi),
    pointRectM(pb, lo, hi),
    ...corners.map((c) => pointSegmentM(c, pa, pb)),
  )
}

/** Distance in metres between a box and a point (0 inside). */
export function boxPointM(box: Box, p: Point): number {
  const plane = planeAt((box.south + box.north) / 2)
  return pointRectM(
    plane(p),
    plane({ lat: box.south, lng: box.west }),
    plane({ lat: box.north, lng: box.east }),
  )
}

/** Distance from a box to a named line (its nearest segment; a single point counts too). */
export function boxLineM(box: Box, points: readonly Point[]): number {
  if (points.length === 1) return boxPointM(box, points[0]!)
  let best = Infinity
  for (let i = 1; i < points.length && best > 0; i++) {
    best = Math.min(best, boxSegmentM(box, points[i - 1]!, points[i]!))
  }
  return best
}

// ---- nearest anchors ------------------------------------------------------------------------

const better = (a: VenueAnchor, b: VenueAnchor | null) =>
  !b ||
  a.distanceM < b.distanceM ||
  (a.distanceM === b.distanceM && (a.name < b.name || (a.name === b.name && a.ref < b.ref)))

/** A grid over anchors so a venue looks at the cells around it, not every anchor. */
function grid<T>(items: readonly T[], boxOf: (t: T) => Box, cellDeg: number) {
  const cells = new Map<string, T[]>()
  for (const it of items) {
    const b = boxOf(it)
    for (let y = Math.floor(b.south / cellDeg); y <= Math.floor(b.north / cellDeg); y++) {
      for (let x = Math.floor(b.west / cellDeg); x <= Math.floor(b.east / cellDeg); x++) {
        const k = `${x}:${y}`
        const list = cells.get(k)
        if (list) list.push(it)
        else cells.set(k, [it])
      }
    }
  }
  return (box: Box, reachM: number): T[] => {
    const dLat = reachM / M_PER_DEG_LAT
    const dLng =
      reachM / (M_PER_DEG_LAT * Math.cos(((box.south + box.north) / 2) * (Math.PI / 180)))
    const out = new Set<T>()
    for (
      let y = Math.floor((box.south - dLat) / cellDeg);
      y <= Math.floor((box.north + dLat) / cellDeg);
      y++
    ) {
      for (
        let x = Math.floor((box.west - dLng) / cellDeg);
        x <= Math.floor((box.east + dLng) / cellDeg);
        x++
      ) {
        for (const it of cells.get(`${x}:${y}`) ?? []) out.add(it)
      }
    }
    return [...out]
  }
}

const lineBox = (l: NamedLine): Box => ({
  south: Math.min(...l.points.map((p) => p.lat)),
  north: Math.max(...l.points.map((p) => p.lat)),
  west: Math.min(...l.points.map((p) => p.lng)),
  east: Math.max(...l.points.map((p) => p.lng)),
})
const pointBox = (p: NamedPoint): Box => ({ south: p.lat, north: p.lat, west: p.lng, east: p.lng })

const roundM = (m: number) => Math.round(m)

/**
 * Builds the lookup once per extract; the returned function gives the nearest anchor of each
 * kind for one venue's geometry (null when none is within reach).
 */
export function anchorFinder(ctx: AnchorContext, opts: AnchorOptions = DEFAULT_ANCHOR_OPTIONS) {
  // Long roads span many cells; 0.01 degrees (about 1.1 km) keeps that bounded.
  const streets = grid(
    ctx.streets.filter((s) => s.points.length > 0),
    lineBox,
    0.01,
  )
  const landmarks = grid(ctx.landmarks, pointBox, 0.01)
  const localities = grid(ctx.localities, pointBox, 0.05)
  return (g: Pick<Geometry, 'bbox'>): VenueAnchors => {
    let street: VenueAnchor | null = null
    for (const s of streets(g.bbox, opts.streetM)) {
      const d = roundM(boxLineM(g.bbox, s.points))
      const a: VenueAnchor = { kind: 'street', ref: s.ref, name: s.name, distanceM: d }
      if (d <= opts.streetM && better(a, street)) street = a
    }
    const nearestPoint = (
      kind: AnchorKind,
      find: (b: Box, m: number) => NamedPoint[],
      reach: number,
    ) => {
      let best: VenueAnchor | null = null
      for (const p of find(g.bbox, reach)) {
        const d = roundM(boxPointM(g.bbox, p))
        const a: VenueAnchor = { kind, ref: p.ref, name: p.name, distanceM: d }
        if (d <= reach && better(a, best)) best = a
      }
      return best
    }
    return {
      street,
      landmark: nearestPoint('landmark', landmarks, opts.landmarkM),
      locality: nearestPoint('locality', localities, opts.localityM),
    }
  }
}

/**
 * Keeps the anchors within reach of any of the boxes (what parse.ts hands on). Roads are cut
 * into the segments that are within reach, so a national highway becomes its few pieces near
 * pitches instead of a box across a province.
 */
export function anchorsNear(
  ctx: AnchorContext,
  boxes: readonly Box[],
  opts: AnchorOptions = DEFAULT_ANCHOR_OPTIONS,
): AnchorContext {
  const near = grid(boxes, (b) => b, 0.01)
  const streets: NamedLine[] = []
  for (const s of ctx.streets) {
    const pieces =
      s.points.length === 1 ? [s.points] : s.points.slice(1).map((p, i) => [s.points[i]!, p])
    for (const seg of pieces) {
      const box = lineBox({ ref: s.ref, name: s.name, points: seg })
      if (near(box, opts.streetM).some((v) => boxLineM(v, seg) <= opts.streetM)) {
        streets.push({ ref: s.ref, name: s.name, points: seg })
      }
    }
  }
  const within = (p: NamedPoint, m: number) =>
    near(pointBox(p), m).some((v) => boxPointM(v, p) <= m)
  return {
    streets,
    landmarks: ctx.landmarks.filter((p) => within(p, opts.landmarkM)),
    localities: ctx.localities.filter((p) => within(p, opts.localityM)),
  }
}
