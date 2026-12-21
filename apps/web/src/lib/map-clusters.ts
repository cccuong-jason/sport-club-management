import type { LatLng, MapBox, MapPin } from './games-map'

/*
 * Pin clustering for the Games map (ADR 0055), kept apart from lib/games-map so only the
 * lazily loaded map chunk carries it.
 *
 * The rule is "no two markers overlap", at every zoom: each node (a place's pin or a cluster's
 * pill) takes a screen box of its drawn size plus a gap, and any two whose boxes meet merge,
 * until none do. Positions are web-mercator pixels at the whole zoom step, the smallest scale
 * inside that step, so zooming in within the step only moves markers apart.
 */

export type SportCount = { sport: string; count: number }
type Clusterable = Pick<MapPin, 'key' | 'location' | 'count' | 'sports'>
export type MapNode<P> =
  | { kind: 'pin'; id: string; location: LatLng; pin: P }
  | {
      kind: 'cluster'
      id: string
      location: LatLng
      /** Games in all member places. */
      total: number
      sports: SportCount[]
      members: P[]
      bounds: MapBox
    }

/** Web-mercator world pixels at a MapLibre zoom (its zoom 0 is one 512 px tile). */
export function worldPx(p: LatLng, zoom: number): { x: number; y: number } {
  const scale = 512 * 2 ** zoom
  const sin = Math.min(Math.max(Math.sin((p.lat * Math.PI) / 180), -0.9999), 0.9999)
  return {
    x: ((p.lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

/** Space kept between two markers' boxes. */
export const MARKER_GAP_PX = 8

/** A pin's drawn box, anchored at its bottom tip: icon tile, count, ticket mark. */
const PIN_BOX = { w: 68, h: 42, dy: -21 }

/** Sport discs a cluster's pill shows. */
export const CLUSTER_DISCS = 3

/**
 * A cluster pill's width: up to three stacked sport discs, then the total in LED digits. The
 * marker draws itself with the same numbers, so the box clustering uses is the drawn one.
 */
export function clusterPillWidth(sports: number, total: number): number {
  const discs = Math.min(CLUSTER_DISCS, Math.max(1, sports))
  return 8 + 28 + (discs - 1) * 18 + 6 + 13 * String(total).length + 12
}
const CLUSTER_H = 40

type Group<P> = {
  members: { p: P; px: { x: number; y: number } }[]
  total: number
  x: number
  y: number
  w: number
  h: number
  dy: number
}

function groupOf<P extends Clusterable>(members: Group<P>['members']): Group<P> {
  const total = members.reduce((n, m) => n + m.p.count, 0)
  const x = members.reduce((n, m) => n + m.px.x * m.p.count, 0) / total
  const y = members.reduce((n, m) => n + m.px.y * m.p.count, 0) / total
  if (members.length === 1) return { members, total, x, y, ...PIN_BOX }
  const sports = new Set(members.flatMap((m) => m.p.sports.map((s) => s.sport))).size
  return { members, total, x, y, w: clusterPillWidth(sports, total), h: CLUSTER_H, dy: 0 }
}

const overlaps = <P>(a: Group<P>, b: Group<P>) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * MARKER_GAP_PX &&
  Math.abs(a.y + a.dy - (b.y + b.dy)) * 2 < a.h + b.h + 2 * MARKER_GAP_PX

const firstKey = <P extends Clusterable>(g: Group<P>) => g.members[0]!.p.key

/**
 * Groups places whose markers would overlap at a zoom: the busiest group takes every group it
 * touches, and the pass repeats (a grown cluster can touch new neighbours) until none touch.
 */
function groupsAt<P extends Clusterable>(pins: readonly P[], zoom: number): Group<P>[] {
  const z = Math.floor(zoom)
  let groups = pins.map((p) => groupOf([{ p, px: worldPx(p.location, z) }]))
  for (let changed = true; changed;) {
    changed = false
    groups.sort((a, b) => b.total - a.total || (firstKey(a) < firstKey(b) ? -1 : 1))
    const used = new Set<number>()
    const next: Group<P>[] = []
    for (let i = 0; i < groups.length; i++) {
      if (used.has(i)) continue
      let g = groups[i]!
      for (let j = i + 1; j < groups.length; j++) {
        if (used.has(j) || !overlaps(g, groups[j]!)) continue
        g = groupOf([...g.members, ...groups[j]!.members])
        used.add(j)
        changed = true
      }
      next.push(g)
    }
    groups = next
  }
  return groups
}

/**
 * The map's nodes at a zoom: a pin per lone place, a cluster per group of overlapping places.
 * A cluster's id is the sorted member keys, so the same group keeps its id (and its marker)
 * across renders.
 */
export function clusterPins<P extends Clusterable>(pins: readonly P[], zoom: number): MapNode<P>[] {
  return groupsAt(pins, zoom).map((g): MapNode<P> => {
    if (g.members.length === 1) {
      const p = g.members[0]!.p
      return { kind: 'pin', id: p.key, location: p.location, pin: p }
    }
    const members = g.members.map((m) => m.p)
    const bySport = new Map<string, number>()
    for (const m of members) {
      for (const s of m.sports) bySport.set(s.sport, (bySport.get(s.sport) ?? 0) + s.count)
    }
    const lats = members.map((m) => m.location.lat)
    const lngs = members.map((m) => m.location.lng)
    return {
      kind: 'cluster',
      id: `c:${members
        .map((m) => m.key)
        .sort()
        .join('|')}`,
      location: {
        lat: members.reduce((n, m) => n + m.location.lat * m.count, 0) / g.total,
        lng: members.reduce((n, m) => n + m.location.lng * m.count, 0) / g.total,
      },
      total: g.total,
      sports: [...bySport]
        .map(([sport, count]) => ({ sport, count }))
        .sort((x, y) => y.count - x.count || (x.sport < y.sport ? -1 : 1)),
      // Busiest place first: the fan's top disc.
      members: [...members].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1)),
      bounds: {
        minLat: Math.min(...lats),
        maxLat: Math.max(...lats),
        minLng: Math.min(...lngs),
        maxLng: Math.max(...lngs),
      },
    }
  })
}

/**
 * The first whole zoom above `zoom` at which a cluster's places no longer all share one marker,
 * or null when even `maxZoom` keeps them together (one block: the map fans them out instead).
 */
export function expansionZoom(
  members: readonly Clusterable[],
  zoom: number,
  maxZoom: number,
): number | null {
  for (let z = Math.floor(zoom) + 1; z <= maxZoom; z++) {
    if (groupsAt(members, z).length > 1) return z
  }
  return null
}

/** Where the i-th of `count` fanned-out places sits: on a circle, the first at the top. */
export function fanOffset(i: number, count: number, radius: number): { x: number; y: number } {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / count
  return { x: Math.round(Math.cos(a) * radius), y: Math.round(Math.sin(a) * radius) }
}

/** Places a fan shows at once; past that, six and a "more places" pager. */
export const FAN_MAX = 7
