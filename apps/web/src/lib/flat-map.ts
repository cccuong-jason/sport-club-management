import type { AreaMark } from '@scm/contract'
import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl'
import type { LatLng, MapBox } from './map-box'
import { tokenColor } from './token-color'

/*
 * The plain map of wards (ADR 0077): our own outlines on one colour, without any tiles, so no other
 * host learns which wards somebody looks at. An area's small drawing (`mark`, ADR 0067) lies exactly in
 * its frame, so it is a shape on the map too. Pure.
 */

/** An area that can be drawn: one without an outline cannot. */
export type Shape = { code: string; frame: MapBox; mark: AreaMark }
export type Position = [lng: number, lat: number]
type Ring = Position[]

export const drawn = <T extends { frame: MapBox | null; mark: AreaMark | null }>(a: T) =>
  a.frame !== null && a.mark !== null ? (a as T & { frame: MapBox; mark: AreaMark }) : null

const inRing = ([x, y]: Position, ring: Ring) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]!
    const [bx, by] = ring[j]!
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

const cache = new WeakMap<AreaMark, Ring[][]>()

/** The mark's rings back on the map, as the polygons of a GeoJSON MultiPolygon. */
export function polygonsOf({ frame, mark }: Shape): Ring[][] {
  const known = cache.get(mark)
  if (known) return known
  const kx = Math.cos((((frame.minLat + frame.maxLat) / 2) * Math.PI) / 180)
  const scale =
    Math.max((frame.maxLng - frame.minLng) * kx, frame.maxLat - frame.minLat) /
    Math.max(mark.width, mark.height)
  const polygons: Ring[][] = []
  for (const part of mark.path.split('M').slice(1)) {
    const ring = part
      .replace('Z', '')
      .split('L')
      .map((p): Position => {
        const [x, y] = p.trim().split(' ').map(Number)
        return [frame.minLng + (x! * scale) / kx, frame.maxLat - y! * scale]
      })
    if (ring.length < 3 || ring.flat().some(Number.isNaN)) continue
    ring.push(ring[0]!)
    // A ring inside another one is a hole in it.
    const around = polygons.find(([outer]) => inRing(ring[0]!, outer!))
    if (around) around.push(ring)
    else polygons.push([ring])
  }
  cache.set(mark, polygons)
  return polygons
}

/** The area a point lies in. */
export function shapeAt<T extends Shape>(shapes: readonly T[], { lat, lng }: LatLng): T | null {
  const at: Position = [lng, lat]
  return (
    shapes.find(
      (s) =>
        lat >= s.frame.minLat &&
        lat <= s.frame.maxLat &&
        lng >= s.frame.minLng &&
        lng <= s.frame.maxLng &&
        polygonsOf(s).some(
          ([outer, ...holes]) => inRing(at, outer!) && !holes.some((h) => inRing(at, h)),
        ),
    ) ?? null
  )
}

/**
 * Where a number stands in a shape: on the widest stretch of land across it, as near the middle as
 * possible. The middle of a crescent is not in the crescent.
 */
export function insideOf(shape: Shape): LatLng {
  const { frame } = shape
  const rings = polygonsOf(shape).flat()
  const mid = (frame.minLat + frame.maxLat) / 2
  let best = { lat: mid, lng: (frame.minLng + frame.maxLng) / 2, room: 0 }
  for (let i = 2; i <= 10; i++) {
    const lat = frame.minLat + ((frame.maxLat - frame.minLat) * i) / 12
    const cuts = rings
      .flatMap((r) =>
        r.slice(1).flatMap(([bx, by], j) => {
          const [ax, ay] = r[j]!
          return ay > lat !== by > lat ? [ax + ((bx - ax) * (lat - ay)) / (by - ay)] : []
        }),
      )
      .sort((a, b) => a - b)
    for (let j = 0; j + 1 < cuts.length; j += 2) {
      const room = (cuts[j + 1]! - cuts[j]!) * (1 - Math.abs(i - 6) / 12)
      if (room > best.room) best = { lat, lng: (cuts[j]! + cuts[j + 1]!) / 2, room }
    }
  }
  return { lat: best.lat, lng: best.lng }
}

/** One frame around several. */
export const around = (boxes: readonly MapBox[]): MapBox | null =>
  boxes.length === 0
    ? null
    : {
        minLat: Math.min(...boxes.map((b) => b.minLat)),
        minLng: Math.min(...boxes.map((b) => b.minLng)),
        maxLat: Math.max(...boxes.map((b) => b.maxLat)),
        maxLng: Math.max(...boxes.map((b) => b.maxLng)),
      }

/** How deep a ward is filled: one game, two, three, more. */
export const stepOf = (games: number): 1 | 2 | 3 | 4 =>
  Math.min(4, Math.max(1, games)) as 1 | 2 | 3 | 4

/** A thick curve from one place to another. It says who goes where, not which road. */
export function curve(from: LatLng, to: LatLng): Position[] {
  const kx = Math.cos((from.lat * Math.PI) / 180)
  const [dx, dy] = [(to.lng - from.lng) * kx, to.lat - from.lat]
  const mid = [(from.lng + to.lng) / 2 - (dy * 0.12) / kx, (from.lat + to.lat) / 2 + dx * 0.12]
  return Array.from({ length: 25 }, (_, i): Position => {
    const t = i / 24
    const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2]
    return [a * from.lng + b * mid[0]! + c * to.lng, a * from.lat + b * mid[1]! + c * to.lat]
  })
}

/** Colour tokens the map reads from the page. */
const TOKENS = [
  'wards-ground',
  'wards-land',
  'wards-line',
  'wards-1',
  'wards-2',
  'wards-3',
  'wards-4',
  'wards-chosen',
  'person-1',
  'person-2',
  'person-3',
  'person-4',
] as const
export type FlatToken = (typeof TOKENS)[number]
export type FlatColors = Record<FlatToken, string>

export function readFlatColors(el: Element): FlatColors {
  const css = getComputedStyle(el)
  return Object.fromEntries(
    TOKENS.map((t) => [t, tokenColor(css.getPropertyValue(`--${t}`))]),
  ) as FlatColors
}

export type FlatLand = Shape & {
  /** 1 to 4 where somebody played. */
  step?: number
  chosen?: boolean
  /** Land around the wards: under them, and without a border, which would cross theirs. */
  far?: boolean
}
export type FlatWay = { points: Position[]; color: FlatToken }

type Features = {
  type: 'FeatureCollection'
  features: {
    type: 'Feature'
    properties: Record<string, string | number | boolean>
    geometry:
      | { type: 'MultiPolygon'; coordinates: Position[][][] }
      | { type: 'LineString'; coordinates: Position[] }
  }[]
}

export const landData = (land: readonly FlatLand[]): Features => ({
  type: 'FeatureCollection',
  features: [...land.filter((s) => s.far), ...land.filter((s) => !s.far)].map((s) => ({
    type: 'Feature',
    properties: { step: s.step ?? 0, chosen: s.chosen ?? false, far: s.far ?? false },
    geometry: { type: 'MultiPolygon', coordinates: polygonsOf(s) },
  })),
})
export const waysData = (ways: readonly FlatWay[], c: FlatColors): Features => ({
  type: 'FeatureCollection',
  features: ways.map((w) => ({
    type: 'Feature',
    properties: { color: c[w.color] },
    geometry: { type: 'LineString', coordinates: w.points },
  })),
})

const zoomed = (...pairs: [number, number][]): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], ...pairs.flat()] as ExpressionSpecification

export function flatStyle(
  c: FlatColors,
  land: readonly FlatLand[],
  ways: readonly FlatWay[],
): StyleSpecification {
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const
  return {
    version: 8,
    sources: {
      land: { type: 'geojson', data: landData(land), tolerance: 0.2 },
      ways: { type: 'geojson', data: waysData(ways, c) },
    },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': c['wards-ground'] } },
      {
        // A province around is a drawing of a hundred steps: up close its edge is a kilometre or two off.
        id: 'far-edge',
        type: 'line',
        source: 'land',
        filter: ['==', ['get', 'far'], true],
        layout: round,
        paint: {
          'line-color': c['wards-land'],
          'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 6, 14, 384],
        },
      },
      {
        id: 'land',
        type: 'fill',
        source: 'land',
        paint: {
          'fill-color': [
            'match',
            ['get', 'step'],
            ...([1, 2, 3, 4] as const).flatMap((n) => [n, c[`wards-${n}`]]),
            c['wards-land'],
          ] as unknown as ExpressionSpecification,
        },
      },
      {
        // As thick as the gaps between two drawings, which it covers.
        id: 'borders',
        type: 'line',
        source: 'land',
        filter: ['==', ['get', 'far'], false],
        layout: round,
        paint: {
          'line-color': c['wards-line'],
          'line-width': zoomed([6, 0.5], [10, 2], [13, 4]),
        },
      },
      {
        id: 'chosen',
        type: 'line',
        source: 'land',
        filter: ['==', ['get', 'chosen'], true],
        layout: round,
        paint: { 'line-color': c['wards-chosen'], 'line-width': 4 },
      },
      {
        id: 'ways',
        type: 'line',
        source: 'ways',
        layout: round,
        paint: { 'line-color': ['get', 'color'], 'line-width': 8 },
      },
    ],
  }
}
