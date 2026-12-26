import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import type { Area } from '../area'
import { exists, readJson } from '../datasets/files'
import type { WardUnit } from '../wards'
import { boxAreaM2, boxOf, boxRadiusM, ringGeometry, type Box, type Point } from './geometry'
import type { ExtractOpener } from './parse'
import { buildTopology, simplifyLine, unionRings, type NodeArea, type Topology } from './topology'
import { ExtractManifest, readWards, type WardNodes } from './ward-boundaries'

/*
 * Outlines to draw on a map (ADR 0067): every ward, commune and special zone, and every province
 * put together from its own units. The extract's province relations run far out to sea and are
 * not read. Everything is worked out on OSM's own nodes and simplified once per shared border, so
 * neighbours fit exactly. OSM data is ODbL: these shapes are a derived database (ADR 0067).
 */

/** [lng, lat], as GeoJSON has it. */
export type Position = [number, number]

export type OutlineShape = {
  /** GeoJSON MultiPolygon coordinates: outer ring first, then its holes. */
  polygons: Position[][][]
  /** What a camera frames: the main land, without far islands that would make it tiny. */
  frame: Box
  /** The neighbours' own borders (each once), for faint lines. Empty for a province. */
  around: Position[][]
  /** Codes (a ward) or province ids (a province) next to it, the longest border first. */
  neighbours: string[]
  /** The framed part as a small drawing: an SVG path in a box of `width` by `height`. */
  mark: { path: string; width: number; height: number }
}

export type AreaOutlines = {
  md5: string
  wards: Map<string, OutlineShape>
  provinces: Map<string, OutlineShape>
  /** Islets left out so that an outline stays small enough to send, by code or province id. */
  leftOut: Record<string, number>
}

const DETAIL = {
  ward: { toleranceM: 8, decimals: 5, maxBytes: 32_000 },
  province: { toleranceM: 60, decimals: 4, maxBytes: 110_000 },
  /** The neighbours' faint lines need less: a share of the area's own size, at least 30 m. */
  aroundM: 30,
  aroundShare: 1 / 250,
} as const

const rounder = (decimals: number) => {
  const f = 10 ** decimals
  return (p: Point): Position => [Math.round(p.lng * f) / f, Math.round(p.lat * f) / f]
}

type Ring = { nodes: number[]; at: Point[]; box: Box; areaM2: number }

const ringOf = (nodes: number[], point: (n: number) => Point): Ring => {
  const at = nodes.map(point)
  return { nodes, at, box: boxOf(at), areaM2: ringGeometry(at)?.areaM2 ?? 0 }
}

const within = (inner: Box, outer: Box) =>
  inner.south >= outer.south &&
  inner.north <= outer.north &&
  inner.west >= outer.west &&
  inner.east <= outer.east

/** Even-odd; a point on the line may fall on either side. */
function holds(ring: Ring, p: Point): boolean {
  let odd = false
  const { at } = ring
  for (let i = 0, j = at.length - 1; i < at.length; j = i++) {
    const a = at[i]!
    const b = at[j]!
    if (a.lat > p.lat !== b.lat > p.lat) {
      if (p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) odd = !odd
    }
  }
  return odd
}

/** Whether `inner` lies in `outer`: most of its edges' middles do (rings may touch in nodes). */
function liesIn(inner: Ring, outer: Ring): boolean {
  if (inner.areaM2 >= outer.areaM2 || !within(inner.box, outer.box)) return false
  let yes = 0
  const step = Math.max(1, Math.floor(inner.at.length / 9))
  let seen = 0
  for (let i = 1; i < inner.at.length; i += step) {
    const [a, b] = [inner.at[i - 1]!, inner.at[i]!]
    seen++
    if (holds(outer, { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 })) yes++
  }
  return yes * 2 > seen
}

/** Rings as polygons: outer rings, each with the holes in it. An island in a hole is outer. */
function polygonsOf(rings: Ring[]): Ring[][] {
  const sorted = [...rings].sort((a, b) => b.areaM2 - a.areaM2)
  const depth = new Map<Ring, number>()
  const out = new Map<Ring, Ring[]>()
  const large: Ring[] = []
  for (const r of sorted) {
    const around = large.filter((o) => liesIn(r, o))
    depth.set(r, around.length)
    if (around.length % 2 === 0) out.set(r, [r])
    else out.get(around.filter((o) => depth.get(o)! % 2 === 0).at(-1)!)?.push(r)
    large.push(r)
  }
  return [...out.values()]
}

const union = (a: Box, b: Box): Box => ({
  south: Math.min(a.south, b.south),
  west: Math.min(a.west, b.west),
  north: Math.max(a.north, b.north),
  east: Math.max(a.east, b.east),
})

/**
 * The parts a camera frames: the largest, then others while they are a real share of the land or
 * hardly widen the frame. Con Dao does not shrink Ho Chi Minh City to a dot; Phu Quoc stays.
 */
function framed(parts: Ring[][]): { box: Box; parts: Ring[][] } {
  const sorted = [...parts].sort((a, b) => b[0]!.areaM2 - a[0]!.areaM2)
  const total = sorted.reduce((s, p) => s + p[0]!.areaM2, 0)
  let box = sorted[0]![0]!.box
  const kept = [sorted[0]!]
  for (const p of sorted.slice(1)) {
    const next = union(box, p[0]!.box)
    if (p[0]!.areaM2 < total * 0.05 && boxAreaM2(next) > boxAreaM2(box) * 1.02) continue
    box = next
    kept.push(p)
  }
  return { box, parts: kept }
}

const MARK_SIZE = 100
/** About a pixel of a mark drawn 60 px wide. */
const MARK_DETAIL = 1.6

/** The small drawing, simplified for its size; pieces too small to see are left out. */
function markOf(parts: Ring[][], box: Box): OutlineShape['mark'] {
  const kx = Math.cos((((box.south + box.north) / 2) * Math.PI) / 180)
  const w = (box.east - box.west) * kx
  const h = box.north - box.south
  const k = MARK_SIZE / Math.max(w, h)
  const unitM = (Math.max(w, h) * 111_320) / MARK_SIZE
  const xy = (p: Point) => [
    Math.round((p.lng - box.west) * kx * k),
    Math.round((box.north - p.lat) * k),
  ]
  const path = parts
    .flat()
    .filter((r, i) => i === 0 || r.areaM2 > (3 * unitM) ** 2)
    .map((r) => {
      const ids = r.at.map((_, i) => i)
      const far = farthest(r.at)
      const point = (i: number) => r.at[i]!
      const half = (a: number, b: number) =>
        simplifyLine(ids.slice(a, b + 1), point, MARK_DETAIL * unitM, true)
      const pts = [...half(0, far), ...half(far, ids.length - 1).slice(1, -1)].map((i) =>
        xy(point(i)),
      )
      const kept = pts.filter(
        (p, i) => i === 0 || p[0] !== pts[i - 1]![0] || p[1] !== pts[i - 1]![1],
      )
      return kept.length < 3 ? '' : `M${kept.map((p) => p.join(' ')).join('L')}Z`
    })
    .join('')
  return { path, width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
}

function farthest(at: readonly Point[]): number {
  let best = 1
  let max = -1
  for (let i = 1; i < at.length - 1; i++) {
    const d = (at[i]!.lat - at[0]!.lat) ** 2 + (at[i]!.lng - at[0]!.lng) ** 2
    if (d > max) {
      max = d
      best = i
    }
  }
  return best
}

/** Every area of one topology as an outline. `names`: what its neighbours are called by. */
function shapesOf(
  topo: Topology,
  names: readonly string[],
  point: (n: number) => Point,
  detail: { decimals: number; maxBytes: number },
  withAround: boolean,
  leftOut: Record<string, number>,
): Map<string, OutlineShape> {
  const round = rounder(detail.decimals)
  const out = new Map<string, OutlineShape>()
  // A position takes this many characters in JSON: "[106.12345,10.12345],".
  const perPoint = 2 * detail.decimals + 10
  names.forEach((name, i) => {
    const all = topo.rings[i]!.map((r) => ringOf(r, point)).sort((a, b) => b.areaM2 - a.areaM2)
    if (all.length === 0) return
    // Ha Long has two thousand rocks: the smallest go until the outline is small enough.
    const rings: Ring[] = []
    let bytes = 0
    for (const r of all) {
      bytes += r.nodes.length * perPoint
      if (rings.length && bytes > detail.maxBytes) break
      rings.push(r)
    }
    if (rings.length < all.length) leftOut[name] = all.length - rings.length
    const parts = polygonsOf(rings)
    const frame = framed(parts)

    const beside = new Map<number, number>()
    for (const a of topo.arcsOf[i]!) {
      const arc = topo.arcs[a]!
      for (const o of arc.areas) if (o !== i) beside.set(o, (beside.get(o) ?? 0) + arc.lengthM)
    }
    const near = [...beside].sort((a, b) => b[1] - a[1]).map(([o]) => o)
    const own = new Set(topo.arcsOf[i])
    const { box } = frame
    const coarseM = Math.max(DETAIL.aroundM, boxRadiusM(box) * 2 * DETAIL.aroundShare)
    const lines = withAround
      ? [...new Set(near.flatMap((o) => topo.arcsOf[o]!))]
          .filter((a) => {
            const { areas, nodes, lengthM } = topo.arcs[a]!
            // A border, or a piece of land of some size: not each rock off the coast.
            const rock = areas.length === 1 && nodes[0] === nodes[nodes.length - 1]
            return !own.has(a) && lengthM > (rock ? 100 : 10) * coarseM
          })
          .map((a) => simplifyLine(topo.arcs[a]!.nodes, point, coarseM, false))
      : []
    out.set(name, {
      polygons: parts.map((p) => p.map((r) => r.at.map(round))),
      frame: frame.box,
      around: lines.map((l) => l.map((n) => round(point(n)))),
      neighbours: near.map((o) => names[o]!),
      mark: markOf(frame.parts, frame.box),
    })
  })
  return out
}

/**
 * A unit OSM has not drawn leaves a gap whose every side its neighbours have drawn. When only one
 * province around it misses a unit, the gap is that province's land. The unit itself still has
 * no outline: nothing in OSM says what it is called.
 */
export function gapsOf(
  wards: readonly WardNodes[],
  missing: ReadonlySet<string>,
  point: (n: number) => Point,
): Map<string, number[][]> {
  const edge = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`)
  const rings = unionRings(wards.map((w) => ({ id: w.code, rings: w.rings })))
  const atNode = new Map<number, WardNodes[]>()
  const wanted = new Set(rings.flat())
  for (const w of wards)
    for (const r of w.rings)
      for (const n of new Set(r)) {
        if (!wanted.has(n)) continue
        const list = atNode.get(n)
        if (list) list.push(w)
        else atNode.set(n, [w])
      }
  const out = new Map<string, number[][]>()
  for (const nodes of rings) {
    const gap = ringOf(nodes, point)
    const touching = new Set(nodes.flatMap((n) => atNode.get(n)!))
    const edges = new Set(nodes.slice(1).map((n, i) => edge(nodes[i]!, n)))
    // The areas along it reach out of a gap, and fill an island or the mainland.
    const beside = [...touching].filter((w) =>
      w.rings.some((r) => r.some((n, i) => i > 0 && edges.has(edge(r[i - 1]!, n)))),
    )
    if (beside.length < 2) continue
    if (beside.some((w) => w.rings.some((r) => within(boxOf(r.map(point)), gap.box)))) continue
    const provinces = [...new Set(beside.map((w) => w.provinceId))].filter((p) => missing.has(p))
    if (provinces.length !== 1) continue
    out.set(provinces[0]!, [...(out.get(provinces[0]!) ?? []), nodes])
  }
  return out
}

export function buildAreaOutlines(
  source: { md5: string; wards: readonly WardNodes[]; point: (n: number) => Point },
  units: readonly WardUnit[],
): AreaOutlines {
  const { wards, point } = source
  const leftOut: Record<string, number> = {}
  const nodeAreas: NodeArea[] = wards.map((w) => ({ id: w.code, rings: w.rings }))
  const wardShapes = shapesOf(
    buildTopology(nodeAreas, point, DETAIL.ward.toleranceM),
    wards.map((w) => w.code),
    point,
    DETAIL.ward,
    true,
    leftOut,
  )

  const drawn = new Set(wards.map((w) => w.code))
  const missing = new Set(units.filter((u) => !drawn.has(u.code)).map((u) => u.provinceId))
  const gaps = missing.size ? gapsOf(wards, missing, point) : new Map<string, number[][]>()
  const byProvince = new Map<string, NodeArea[]>()
  for (const w of wards) {
    const list = byProvince.get(w.provinceId)
    if (list) list.push({ id: w.code, rings: w.rings })
    else byProvince.set(w.provinceId, [{ id: w.code, rings: w.rings }])
  }
  const ids = [...byProvince.keys()].sort()
  const provinces = ids.map((id) => ({
    id,
    rings: unionRings([...byProvince.get(id)!, { id: 'gaps', rings: gaps.get(id) ?? [] }]),
  }))
  const provinceShapes = shapesOf(
    buildTopology(provinces, point, DETAIL.province.toleranceM),
    ids,
    point,
    DETAIL.province,
    false,
    leftOut,
  )
  return { md5: source.md5, wards: wardShapes, provinces: provinceShapes, leftOut }
}

/** The cached extract's md5 (`<cacheDir>/extract.json`), or null before the first download. */
export async function cachedExtract(
  cacheDir: string,
): Promise<{ md5: string; path: string } | null> {
  const manifest = ExtractManifest.safeParse(await readJson(join(cacheDir, 'extract.json')))
  if (!manifest.success) return null
  const path = join(cacheDir, manifest.data.file)
  return (await exists(path)) ? { md5: manifest.data.md5, path } : null
}

/** The outlines of the cached extract: three passes, about 30 seconds on Vietnam's. */
export async function areaOutlinesFrom(
  extract: { md5: string; path: string },
  opts: { units: readonly WardUnit[]; areas: readonly Area[]; open?: ExtractOpener },
): Promise<AreaOutlines> {
  const open = opts.open ?? (() => createReadStream(extract.path, { highWaterMark: 1 << 20 }))
  const read = await readWards(open, { md5: extract.md5, units: opts.units, areas: opts.areas })
  return buildAreaOutlines({ md5: extract.md5, ...read }, opts.units)
}
