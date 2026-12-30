import { readdir, rm } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { pointInPolygon, type Area } from '../area'
import { exists, readJson, writeJson } from '../datasets/files'
import { addressKey } from '../normalize/address'
import type { WardKind, WardUnit } from '../wards'
import { boxContains, boxOf, M_PER_DEG_LAT, ringGeometry, type Box, type Point } from './geometry'
import { extractPass, NodeTable, type ExtractOpener } from './parse'
import { provinceOf } from './select'

/*
 * Ward outlines from the OSM extract (ADR 0047): the administrative boundaries at level 6
 * that OpenStreetMap contributors drew for the units of July 2025 ("Phuong ...", "Xa ...",
 * "Dac khu ..."), each matched to the official list (config/wards.json) by kind, name and
 * province. OSM data is ODbL: a page whose venues were placed by these outlines prints the
 * OpenStreetMap notice (core, AreaPage.boundaries). The outlines are built from the cached extract and kept next to it as
 * `ward-shapes-<md5>.json`; they are never committed (the repository holds no OSM database).
 *
 *   pass 1  relations: boundary=administrative, admin_level=6, a unit name; member way ids
 *   pass 2  ways: node ids of those member ways
 *   pass 3  nodes: their coordinates (typed arrays)
 *
 * Rings are joined from the member ways, simplified to `toleranceM`, and tested even-odd
 * (outer and inner rings alike), so holes and islands need no role.
 */

export const WARD_SHAPES_FORMAT = 'osm-ward-shapes-v1'

/** Rings as flat [lat, lng, lat, lng, ...] arrays, closed (last point = first). */
const WardShape = z.object({
  code: z.string().regex(/^\d{5}$/),
  ref: z.string().regex(/^relation\/\d+$/),
  rings: z.array(z.array(z.number()).min(8)),
})
export type WardShape = z.infer<typeof WardShape>

export const WardShapesFile = z.object({
  format: z.literal(WARD_SHAPES_FORMAT),
  md5: z.string().regex(/^[a-f0-9]{32}$/),
  toleranceM: z.number().nonnegative(),
  stats: z.object({
    relations: z.number().int().nonnegative(),
    matched: z.number().int().nonnegative(),
    unmatched: z.array(z.string()),
    duplicates: z.number().int().nonnegative(),
    missingGeometry: z.number().int().nonnegative(),
  }),
  shapes: z.array(WardShape),
})
export type WardShapesFile = z.infer<typeof WardShapesFile>

const KIND_PREFIX: readonly [string, WardKind][] = [
  ['phuong', 'ward'],
  ['xa', 'commune'],
  ['dac khu', 'special_zone'],
]

/** "Phuong Sai Gon" -> kind ward, name "Sai Gon" (as written). Null for other names. */
export function unitName(name: string): { kind: WardKind; name: string } | null {
  const words = name.trim().split(/\s+/)
  const folded = addressKey(name)
  for (const [prefix, kind] of KIND_PREFIX) {
    if (folded.startsWith(`${prefix} `)) {
      const n = prefix.split(' ').length
      return { kind, name: words.slice(n).join(' ') }
    }
  }
  return null
}

/**
 * Joins member ways (node id lists) into closed rings by shared end nodes. Ways that do not
 * close a ring (clipped at the extract's edge, a broken relation) are dropped.
 */
export function joinRings(ways: readonly (readonly number[])[]): number[][] {
  const rings: number[][] = []
  const open: (readonly number[])[] = []
  for (const w of ways) {
    if (w.length < 2) continue
    if (w.length >= 4 && w[0] === w[w.length - 1]) rings.push([...w])
    else open.push(w)
  }
  const used = new Array<boolean>(open.length).fill(false)
  const ends = new Map<number, number[]>()
  open.forEach((w, i) => {
    for (const n of [w[0]!, w[w.length - 1]!]) {
      const list = ends.get(n)
      if (list) list.push(i)
      else ends.set(n, [i])
    }
  })
  for (let i = 0; i < open.length; i++) {
    if (used[i]) continue
    used[i] = true
    const ring = [...open[i]!]
    for (;;) {
      const last = ring[ring.length - 1]!
      if (last === ring[0] && ring.length >= 4) {
        rings.push(ring)
        break
      }
      const next = (ends.get(last) ?? []).find((j) => !used[j])
      if (next === undefined) break
      used[next] = true
      const w = open[next]!
      const seq = w[0] === last ? w : [...w].reverse()
      for (let k = 1; k < seq.length; k++) ring.push(seq[k]!)
    }
  }
  return rings
}

const mPerDegLng = (lat: number) => M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)

/** Douglas-Peucker on a closed ring, in metres around its first point; stays closed. */
export function simplifyRing(points: readonly Point[], toleranceM: number): Point[] {
  if (points.length <= 4 || toleranceM <= 0) return [...points]
  const kx = mPerDegLng(points[0]!.lat)
  const xy = points.map((p) => [p.lng * kx, p.lat * M_PER_DEG_LAT] as const)
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  // A closed ring: split at the point farthest from the start so both halves are open lines.
  let far = 1
  let farD = -1
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.hypot(xy[i]![0] - xy[0]![0], xy[i]![1] - xy[0]![1])
    if (d > farD) {
      farD = d
      far = i
    }
  }
  keep[far] = 1
  const stack: [number, number][] = [
    [0, far],
    [far, points.length - 1],
  ]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let idx = -1
    let max = toleranceM
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(xy[i]!, xy[a]!, xy[b]!)
      if (d > max) {
        max = d
        idx = i
      }
    }
    if (idx >= 0) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  const out = points.filter((_, i) => keep[i])
  return out.length >= 4 ? out : [...points]
}

function segmentDistance(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

type BoundaryRelation = { id: number; kind: WardKind; name: string; wayIds: number[] }

const round6 = (v: number) => Math.round(v * 1e6) / 1e6

type WardReadOptions = {
  md5: string
  units: readonly WardUnit[]
  areas: readonly Area[]
  toleranceM?: number
}

/** The matched outlines as OSM drew them: rings of node ids, before any simplification. */
export type WardNodes = {
  code: string
  provinceId: string
  rings: number[][]
}

/** Parses the extract's ward boundaries and matches them to the official units. */
export async function parseWardShapes(
  open: ExtractOpener,
  opts: WardReadOptions,
): Promise<WardShapesFile> {
  return (await readWards(open, opts)).file
}

/** `parseWardShapes`, with the node rings behind the shapes: neighbours share their nodes. */
export async function readWards(
  open: ExtractOpener,
  opts: WardReadOptions,
): Promise<{ file: WardShapesFile; wards: WardNodes[]; point: (node: number) => Point }> {
  const toleranceM = opts.toleranceM ?? 10
  const relations: BoundaryRelation[] = []
  // Relations come last in a sorted extract; nodes and ways are skipped cheaply.
  await extractPass(
    open,
    {
      relation(id, members, tagsFn) {
        const t = tagsFn()
        if (t.boundary !== 'administrative' || t.admin_level !== '6') return
        const u = unitName(t['name:vi'] ?? t.name ?? '')
        if (!u) return
        const wayIds = members.filter((m) => m.type === 1).map((m) => m.id)
        if (wayIds.length) relations.push({ id, ...u, wayIds })
      },
    },
    false,
  )
  const wanted = new Set(relations.flatMap((r) => r.wayIds))
  const wayRefs = new Map<number, number[]>()
  const nodes = new NodeTable()
  await extractPass(
    open,
    {
      way(id, refs) {
        if (!wanted.has(id)) return
        wayRefs.set(id, refs)
        for (const r of refs) nodes.add(r)
      },
    },
    true,
  )
  nodes.seal()
  await extractPass(open, { node: (id, lat, lng) => nodes.set(id, lat, lng) }, true)

  // Units by kind and folded name; an exact spelling or the province decides between twins.
  const byName = new Map<string, WardUnit[]>()
  for (const u of opts.units) {
    const k = `${u.kind}|${addressKey(u.name)}`
    const list = byName.get(k)
    if (list) list.push(u)
    else byName.set(k, [u])
  }
  const exact = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  const areaById = new Map(opts.areas.map((a) => [a.id, a]))
  const namedLike = (r: BoundaryRelation): WardUnit[] => {
    const all = byName.get(`${r.kind}|${addressKey(r.name)}`) ?? []
    const same = all.filter((u) => exact(u.name) === exact(r.name))
    return same.length ? same : all
  }

  // The provinces along each border way, from the outlines only one unit can be.
  const provincesAt = new Map<number, Set<string>>()
  for (const r of relations) {
    const units = namedLike(r)
    if (units.length !== 1) continue
    for (const w of r.wayIds) {
      const set = provincesAt.get(w)
      if (set) set.add(units[0]!.provinceId)
      else provincesAt.set(w, new Set([units[0]!.provinceId]))
    }
  }
  /** Metres of border `r` shares with outlines known to lie in each province. */
  const sharedM = (r: BoundaryRelation): Map<string, number> => {
    const out = new Map<string, number>()
    for (const w of r.wayIds) {
      const at = provincesAt.get(w)
      if (!at) continue
      const pts = (wayRefs.get(w) ?? []).map((n) => nodes.point(n)).filter((p) => p !== null)
      let m = 0
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!]
        m += Math.hypot((a.lat - b.lat) * M_PER_DEG_LAT, (a.lng - b.lng) * mPerDegLng(a.lat))
      }
      for (const p of at) out.set(p, (out.get(p) ?? 0) + m)
    }
    return out
  }

  /*
   * Twins (one name in several provinces): an outline belongs to the province it shares by far
   * the most border with. The clearest is settled first and its unit is then taken, so the twin
   * just across the same provincial border has only its own unit left.
   */
  const twins = new Map<number, WardUnit>()
  const taken = new Set<string>()
  const ambiguous = relations.filter((r) => namedLike(r).length > 1)
  const shared = new Map(ambiguous.map((r) => [r.id, sharedM(r)]))
  for (;;) {
    let best: { r: BoundaryRelation; unit: WardUnit; times: number } | null = null
    for (const r of ambiguous) {
      if (twins.has(r.id)) continue
      const [a, b] = namedLike(r)
        .filter((u) => !taken.has(u.code))
        .map((unit) => ({ unit, m: shared.get(r.id)!.get(unit.provinceId) ?? 0 }))
        .sort((x, y) => y.m - x.m)
      if (!a?.m) continue
      const times = b?.m ? a.m / b.m : Infinity
      if (times >= 2 && (!best || times > best.times)) best = { r, unit: a.unit, times }
    }
    if (!best) break
    twins.set(best.r.id, best.unit)
    taken.add(best.unit.code)
  }

  const stats: WardShapesFile['stats'] = {
    relations: relations.length,
    matched: 0,
    unmatched: [],
    duplicates: 0,
    missingGeometry: 0,
  }
  const byCode = new Map<string, { shape: WardShape; nodes: WardNodes }[]>()
  for (const r of relations) {
    const rings: Point[][] = []
    const nodeRings: number[][] = []
    for (const ids of joinRings(r.wayIds.map((w) => wayRefs.get(w) ?? []))) {
      const pts = ids.map((n) => nodes.point(n))
      if (pts.some((p) => p === null)) continue
      rings.push(simplifyRing(pts as Point[], toleranceM))
      nodeRings.push(ids)
    }
    if (rings.length === 0) {
      stats.missingGeometry++
      continue
    }
    let candidates = namedLike(r)
    if (candidates.length > 1) {
      const twin = twins.get(r.id)
      if (twin) candidates = [twin]
    }
    if (candidates.length > 1) {
      // Else the one whose province holds the outline's centre (its polygon, else its box; boxes
      // overlap along borders), else the partition rule.
      const largest = rings.reduce((a, b) => (b.length > a.length ? b : a))
      const g = ringGeometry(largest)
      if (g) {
        const holds = (id: string) => {
          const a = areaById.get(id)
          if (!a || !boxContains(a.bbox, g)) return false
          return !a.polygon || pointInPolygon(g.lat, g.lng, a.polygon as [number, number][])
        }
        const inside = candidates.filter((u) => holds(u.provinceId))
        const province = provinceOf(g, opts.areas)?.id
        candidates = inside.length === 1 ? inside : inside.filter((u) => u.provinceId === province)
      } else candidates = []
    }
    if (candidates.length !== 1) {
      stats.unmatched.push(`relation/${r.id} ${r.kind} ${r.name}`)
      continue
    }
    const { code, provinceId } = candidates[0]!
    const shape: WardShape = {
      code,
      ref: `relation/${r.id}`,
      rings: rings.map((ring) => ring.flatMap((p) => [round6(p.lat), round6(p.lng)])),
    }
    const entry = { shape, nodes: { code, provinceId, rings: nodeRings } }
    const list = byCode.get(code)
    if (list) list.push(entry)
    else byCode.set(code, [entry])
  }
  const matched: { shape: WardShape; nodes: WardNodes }[] = []
  for (const list of byCode.values()) {
    // Two outlines for one unit: neither is trusted.
    if (list.length > 1) stats.duplicates += list.length
    else matched.push(list[0]!)
  }
  matched.sort((a, b) => (a.shape.code < b.shape.code ? -1 : 1))
  stats.matched = matched.length
  stats.unmatched.sort()
  return {
    file: {
      format: WARD_SHAPES_FORMAT,
      md5: opts.md5,
      toleranceM,
      stats,
      shapes: matched.map((m) => m.shape),
    },
    wards: matched.map((m) => m.nodes),
    point: (n) => nodes.point(n)!,
  }
}

export type WardBoundaries = {
  /**
   * The unit whose outline holds the point, when the point is at least `marginM` metres from
   * every edge (a pin's accuracy) and no other outline holds it. Null otherwise.
   */
  unitAt(p: Point, marginM: number): WardUnit | null
  /** True when the box of any outline meets this box: false means no unit has a point in it. */
  touches(b: Box): boolean
  readonly size: number
  /** The extract's md5: a new extract may move outlines. */
  readonly md5: string
}

type Indexed = { unit: WardUnit; bbox: Box; rings: Float64Array[] }

export function wardBoundaries(file: WardShapesFile, units: readonly WardUnit[]): WardBoundaries {
  const byCode = new Map(units.map((u) => [u.code, u]))
  const shapes: Indexed[] = []
  for (const s of file.shapes) {
    const unit = byCode.get(s.code)
    if (!unit) continue
    const rings = s.rings.map((r) => Float64Array.from(r))
    const pts: Point[] = []
    for (const r of rings)
      for (let i = 0; i < r.length; i += 2) pts.push({ lat: r[i]!, lng: r[i + 1]! })
    shapes.push({ unit, bbox: boxOf(pts), rings })
  }
  return {
    size: shapes.length,
    md5: file.md5,
    touches: (b) =>
      shapes.some(
        ({ bbox }) =>
          bbox.south <= b.north &&
          bbox.north >= b.south &&
          bbox.west <= b.east &&
          bbox.east >= b.west,
      ),
    unitAt(p, marginM) {
      let hit: Indexed | null = null
      for (const s of shapes) {
        const b = s.bbox
        if (p.lat < b.south || p.lat > b.north || p.lng < b.west || p.lng > b.east) continue
        if (!inside(s.rings, p)) continue
        if (hit) return null // overlapping outlines: no answer
        hit = s
      }
      if (!hit) return null
      return edgeDistanceM(hit.rings, p) >= marginM ? hit.unit : null
    },
  }
}

/** Even-odd over every ring: holes and several outer rings need no roles. */
function inside(rings: readonly Float64Array[], p: Point): boolean {
  let odd = false
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const yi = r[i]!
      const xi = r[i + 1]!
      const yj = r[j]!
      const xj = r[j + 1]!
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) {
        odd = !odd
      }
    }
  }
  return odd
}

function edgeDistanceM(rings: readonly Float64Array[], p: Point): number {
  const kx = mPerDegLng(p.lat)
  const at = [p.lng * kx, p.lat * M_PER_DEG_LAT] as const
  let min = Infinity
  for (const r of rings) {
    for (let i = 2; i < r.length; i += 2) {
      const a = [r[i - 1]! * kx, r[i - 2]! * M_PER_DEG_LAT] as const
      const b = [r[i + 1]! * kx, r[i]! * M_PER_DEG_LAT] as const
      const d = segmentDistance(at, a, b)
      if (d < min) min = d
    }
  }
  return min
}

export const ExtractManifest = z.object({
  file: z.string().regex(/^[a-z0-9._-]+$/),
  md5: z.string().regex(/^[a-f0-9]{32}$/),
})

/**
 * The ward outlines of the cached extract (`<cacheDir>/extract.json`): read from
 * `ward-shapes-<md5>.json`, else parsed from the extract (three passes, about 25 seconds on
 * the Vietnam extract) and kept there; outlines of older extracts are removed. Null when no
 * extract has been downloaded yet.
 */
export async function wardShapesFor(
  cacheDir: string,
  opts: {
    units: readonly WardUnit[]
    areas: readonly Area[]
    open?: (path: string) => ExtractOpener
  },
): Promise<WardShapesFile | null> {
  const manifest = ExtractManifest.safeParse(await readJson(join(cacheDir, 'extract.json')))
  if (!manifest.success) return null
  const { file, md5 } = manifest.data
  const path = join(cacheDir, `ward-shapes-${md5}.json`)
  const cached = WardShapesFile.safeParse(await readJson(path))
  if (cached.success && cached.data.md5 === md5) return cached.data
  const pbf = join(cacheDir, file)
  if (!(await exists(pbf))) return null
  const opener = opts.open?.(pbf) ?? (() => createReadStream(pbf, { highWaterMark: 1 << 20 }))
  const shapes = await parseWardShapes(opener, { md5, units: opts.units, areas: opts.areas })
  await writeJson(path, shapes)
  for (const name of await readdir(cacheDir)) {
    if (/^ward-shapes-[a-f0-9]{32}\.json$/.test(name) && name !== `ward-shapes-${md5}.json`) {
      await rm(join(cacheDir, name), { force: true })
    }
  }
  return shapes
}
