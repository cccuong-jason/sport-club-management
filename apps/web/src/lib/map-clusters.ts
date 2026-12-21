import type { OpenMatchPin } from '@scm/contract'
import type { LatLng, MapBox } from './games-map'

/*
 * Pin clustering for the Games map (ADR 0055), kept apart from lib/games-map so only the
 * lazily loaded map chunk carries it.
 */

export type SportCount = { sport: string; count: number }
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

/**
 * Greedy screen-space clustering, recomputed per zoom (it does not depend on panning): below
 * `maxZoom`, the busiest place takes every place within `radiusPx` of it. A cluster's id is
 * the sorted member keys, so the same group keeps its id (and its marker) across renders.
 */
export function clusterPins<P extends Pick<OpenMatchPin, 'key' | 'location' | 'count' | 'sports'>>(
  pins: readonly P[],
  zoom: number,
  opts: { radiusPx: number; maxZoom: number },
): MapNode<P>[] {
  if (zoom >= opts.maxZoom) {
    return pins.map((p) => ({ kind: 'pin', id: p.key, location: p.location, pin: p }))
  }
  const z = Math.floor(zoom)
  const pts = pins
    .map((p) => ({ p, px: worldPx(p.location, z) }))
    .sort((a, b) => b.p.count - a.p.count || (a.p.key < b.p.key ? -1 : 1))
  const used = new Set<string>()
  const out: MapNode<P>[] = []
  for (const a of pts) {
    if (used.has(a.p.key)) continue
    used.add(a.p.key)
    const group = [a]
    for (const b of pts) {
      if (used.has(b.p.key)) continue
      if (Math.hypot(a.px.x - b.px.x, a.px.y - b.px.y) <= opts.radiusPx) {
        used.add(b.p.key)
        group.push(b)
      }
    }
    if (group.length === 1) {
      out.push({ kind: 'pin', id: a.p.key, location: a.p.location, pin: a.p })
      continue
    }
    const members = group.map((g) => g.p)
    const total = members.reduce((n, m) => n + m.count, 0)
    const bySport = new Map<string, number>()
    for (const m of members) {
      for (const s of m.sports) bySport.set(s.sport, (bySport.get(s.sport) ?? 0) + s.count)
    }
    const lats = members.map((m) => m.location.lat)
    const lngs = members.map((m) => m.location.lng)
    out.push({
      kind: 'cluster',
      id: `c:${members
        .map((m) => m.key)
        .sort()
        .join('|')}`,
      location: {
        lat: members.reduce((n, m) => n + m.location.lat * m.count, 0) / total,
        lng: members.reduce((n, m) => n + m.location.lng * m.count, 0) / total,
      },
      total,
      sports: [...bySport]
        .map(([sport, count]) => ({ sport, count }))
        .sort((x, y) => y.count - x.count || (x.sport < y.sport ? -1 : 1)),
      members,
      bounds: {
        minLat: Math.min(...lats),
        maxLat: Math.max(...lats),
        minLng: Math.min(...lngs),
        maxLng: Math.max(...lngs),
      },
    })
  }
  return out
}
