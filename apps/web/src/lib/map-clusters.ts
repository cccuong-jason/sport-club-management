import type { LatLng, MapBox, MapPin } from './games-map'

/*
 * Pin clustering for the Games map (ADR 0055), kept apart from lib/games-map so only the
 * lazily loaded map chunk carries it.
 *
 * The rule is "no two markers overlap", at every zoom: each node (one place, or a pile of
 * places) takes a screen box of its drawn size plus a gap, and any two whose boxes meet merge,
 * until none do. Positions are web-mercator pixels at the zoom step (half a zoom), the smallest
 * scale inside that step, so zooming in within the step only moves markers apart.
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

/** The zoom step the markers are laid out for. */
export const zoomStep = (zoom: number) => Math.floor(zoom * 2) / 2

/** Space kept between two markers' boxes. */
export const MARKER_GAP_PX = 8

/** Ball cutouts a marker shows at most: the most common sports there. */
export const PILE_MAX = 3

/** What the marker's size depends on besides the games: the screen, and the label's word. */
export type MarkerLook = {
  /** Smaller piles below 1024 px. */
  phone: boolean
  /** Letters in the label's unit ("games" is 5). */
  unit: number
  /** The chosen place, labelled with its name instead of a count. */
  named?: { key: string; letters: number }
}
/** A name's label is cut off past this width. */
export const NAME_MAX_PX = 240
const DEFAULT_LOOK: MarkerLook = { phone: false, unit: 5 }

export type MarkerBox = {
  /** The whole marker: the balls and the label under them. */
  w: number
  h: number
  /** The balls' own box and how many there are. */
  pile: { w: number; h: number; balls: number }
  /** The label's size: bigger from 8 games on. */
  font: number
  line: number
}

/**
 * A marker's drawn box, centred on its place: one ball for one sport, else a pile of two or
 * three in one of three sizes by the number of games, then the label. The marker draws itself
 * with these numbers, so the box clustering uses is the drawn one.
 */
export function markerBox(
  sports: number,
  total: number,
  look = DEFAULT_LOOK,
  named = false,
): MarkerBox {
  const balls = Math.min(PILE_MAX, Math.max(1, sports))
  const z = Math.round((total >= 20 ? 104 : total >= 8 ? 88 : 72) * (look.phone ? 0.8 : 1))
  const one = Math.round((total >= 20 ? 76 : total >= 8 ? 66 : 58) * (look.phone ? 0.84 : 1))
  const pile =
    balls === 1
      ? { w: one, h: one, balls }
      : { w: z, h: balls === 2 ? Math.round(z * 0.66) : z, balls }
  const font = total >= 8 ? 23 : 18
  const line = Math.ceil(font * 1.15)
  // One game shows its kick-off time; more show "12 games".
  const letters = total === 1 ? 5 : String(total).length + 1 + look.unit
  const text =
    named && look.named
      ? Math.min(NAME_MAX_PX, look.named.letters * font * 0.62)
      : letters * font * 0.6
  return {
    w: Math.max(pile.w, Math.ceil(text)),
    h: pile.h + line,
    pile,
    font,
    line,
  }
}

type Group<P> = {
  members: { p: P; px: { x: number; y: number } }[]
  total: number
  x: number
  y: number
  w: number
  h: number
}

function groupOf<P extends Clusterable>(members: Group<P>['members'], look: MarkerLook): Group<P> {
  const total = members.reduce((n, m) => n + m.p.count, 0)
  const x = members.reduce((n, m) => n + m.px.x * m.p.count, 0) / total
  const y = members.reduce((n, m) => n + m.px.y * m.p.count, 0) / total
  const sports = new Set(members.flatMap((m) => m.p.sports.map((s) => s.sport))).size
  const named = members.some((m) => m.p.key === look.named?.key)
  const { w, h } = markerBox(sports, total, look, named)
  return { members, total, x, y, w, h }
}

const overlaps = <P>(a: Group<P>, b: Group<P>) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * MARKER_GAP_PX &&
  Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * MARKER_GAP_PX

const firstKey = <P extends Clusterable>(g: Group<P>) => g.members[0]!.p.key

/**
 * Groups places whose markers would overlap at a zoom: the busiest group takes every group it
 * touches, and the pass repeats (a grown cluster can touch new neighbours) until none touch.
 */
function groupsAt<P extends Clusterable>(
  pins: readonly P[],
  zoom: number,
  look: MarkerLook,
): Group<P>[] {
  const z = zoomStep(zoom)
  let groups = pins.map((p) => groupOf([{ p, px: worldPx(p.location, z) }], look))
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
        g = groupOf([...g.members, ...groups[j]!.members], look)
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
export function clusterPins<P extends Clusterable>(
  pins: readonly P[],
  zoom: number,
  look: MarkerLook = DEFAULT_LOOK,
): MapNode<P>[] {
  return groupsAt(pins, zoom, look).map((g): MapNode<P> => {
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
 * The first zoom step above `zoom` at which a cluster's places no longer all share one marker,
 * or null when even `maxZoom` keeps them together (one block: the map fans them out instead).
 */
export function expansionZoom(
  members: readonly Clusterable[],
  zoom: number,
  maxZoom: number,
  look: MarkerLook = DEFAULT_LOOK,
): number | null {
  for (let z = zoomStep(zoom) + 0.5; z <= maxZoom; z += 0.5) {
    if (groupsAt(members, z, look).length > 1) return z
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
