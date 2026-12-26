import { M_PER_DEG_LAT, type Point } from './geometry'
import { simplifyRing } from './ward-boundaries'

/*
 * Shared borders (ADR 0067). Outlines drawn from the same OSM nodes are cut into arcs wherever
 * the set of areas along a border changes, and every arc is simplified once: two neighbours get
 * the very same line, so no sliver and no overlap shows between them. Pure.
 */

/** An area as closed rings of node ids (first = last). */
export type NodeArea = { id: string; rings: readonly (readonly number[])[] }

export type Arc = {
  /** Node ids along the border, simplified. Closed (first = last) for a ring nobody cuts. */
  nodes: number[]
  /** Which areas it borders, by index: one on the outside of everything, else two. */
  areas: number[]
  lengthM: number
}

export type Topology = {
  arcs: Arc[]
  /** Per area, its rings as simplified node ids. */
  rings: number[][][]
  /** Per area, the arcs of its rings. */
  arcsOf: number[][]
}

const metres = (a: Point, b: Point) => {
  const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180))
  return Math.hypot((a.lat - b.lat) * M_PER_DEG_LAT, (a.lng - b.lng) * M_PER_DEG_LAT * k)
}

/** Douglas-Peucker on an open line of node ids; both ends stay. */
export function simplifyLine(
  nodes: readonly number[],
  point: (id: number) => Point,
  toleranceM: number,
  keepMiddle: boolean,
): number[] {
  if (nodes.length <= 2) return [...nodes]
  const at = nodes.map(point)
  const kx = M_PER_DEG_LAT * Math.cos((at[0]!.lat * Math.PI) / 180)
  const xy = at.map((p) => [p.lng * kx, p.lat * M_PER_DEG_LAT] as const)
  const keep = new Uint8Array(nodes.length)
  keep[0] = keep[nodes.length - 1] = 1
  const stack: [number, number, boolean][] = [[0, nodes.length - 1, keepMiddle]]
  while (stack.length) {
    const [a, b, must] = stack.pop()!
    const [ax, ay] = xy[a]!
    const dx = xy[b]![0] - ax
    const dy = xy[b]![1] - ay
    const len2 = dx * dx + dy * dy
    let idx = -1
    let max = must ? -1 : toleranceM
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]!
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy)
      if (d > max) {
        max = d
        idx = i
      }
    }
    if (idx >= 0) {
      keep[idx] = 1
      stack.push([a, idx, false], [idx, b, false])
    }
  }
  return nodes.filter((_, i) => keep[i])
}

/** Every undirected edge as one number: node ids are renumbered first, so it stays exact. */
const WIDTH = 2 ** 26
const edge = (a: number, b: number) => (a < b ? a * WIDTH + b : b * WIDTH + a)

/** Node ids renumbered from 0, in the order they are met. */
function numbered(areas: readonly NodeArea[]) {
  const index = new Map<number, number>()
  const ids: number[] = []
  for (const area of areas)
    for (const ring of area.rings)
      for (const n of ring)
        if (!index.has(n)) {
          index.set(n, ids.length)
          ids.push(n)
        }
  return { index, ids }
}

export function buildTopology(
  areas: readonly NodeArea[],
  point: (id: number) => Point,
  toleranceM: number,
): Topology {
  const { index, ids } = numbered(areas)
  const rings = areas.map((a) => a.rings.map((ring) => ring.map((n) => index.get(n)!)))

  // Who runs along each edge, and each node's neighbours (a third one makes it a junction).
  const owners = new Map<number, number[]>()
  const first = new Int32Array(ids.length).fill(-1)
  const second = new Int32Array(ids.length).fill(-1)
  const junction = new Uint8Array(ids.length)
  const meet = (a: number, b: number) => {
    if (first[a] === -1 || first[a] === b) first[a] = b
    else if (second[a] === -1 || second[a] === b) second[a] = b
    else junction[a] = 1
  }
  rings.forEach((own, area) => {
    for (const ring of own)
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = [ring[i - 1]!, ring[i]!]
        if (a === b) continue
        const e = edge(a, b)
        const list = owners.get(e)
        if (!list) owners.set(e, [area])
        else if (!list.includes(area)) list.push(area)
        meet(a, b)
        meet(b, a)
      }
  })
  // Also where the areas along the border change, though the line itself does not fork.
  const same = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((x) => b.includes(x))
  for (let n = 0; n < ids.length; n++) {
    if (junction[n] || second[n] === -1) continue
    if (!same(owners.get(edge(n, first[n]!))!, owners.get(edge(n, second[n]!))!)) junction[n] = 1
  }

  type Raw = { nodes: number[]; areas: number[] }
  const raw: Raw[] = []
  const arcAt = new Map<number, number>()
  const parts: { arc: number; forward: boolean }[][][] = rings.map((own) =>
    own.map((ring) => {
      const open = ring.slice(0, -1).filter((n, i, all) => n !== all[(i + 1) % all.length])
      if (open.length < 3) return []
      let start = open.findIndex((n) => junction[n])
      const whole = start < 0
      // A ring nobody cuts starts at its lowest node, whoever draws it and in whichever sense.
      if (whole) start = open.indexOf(Math.min(...open))
      const turn = [...open.slice(start), ...open.slice(0, start), open[start]!]
      const out: { arc: number; forward: boolean }[] = []
      let from = 0
      for (let i = 1; i < turn.length; i++) {
        if (i < turn.length - 1 && !junction[turn[i]!]) continue
        const nodes = turn.slice(from, i + 1)
        from = i
        const e = edge(nodes[0]!, nodes[1]!)
        let arc = arcAt.get(e)
        if (arc === undefined) {
          arc = raw.length
          raw.push({ nodes, areas: owners.get(e)! })
          for (let k = 1; k < nodes.length; k++) arcAt.set(edge(nodes[k - 1]!, nodes[k]!), arc)
        }
        const r = raw[arc]!.nodes
        out.push({ arc, forward: r[0] === nodes[0] && r[1] === nodes[1] })
      }
      return out
    }),
  )

  // Two arcs between the same two nodes would both become one straight line: keep their bend.
  const between = new Map<number, number>()
  for (const r of raw) {
    const k = edge(r.nodes[0]!, r.nodes[r.nodes.length - 1]!)
    between.set(k, (between.get(k) ?? 0) + 1)
  }
  const at = (i: number) => point(ids[i]!)
  const arcs = raw.map((r): Arc => {
    const [a, b] = [r.nodes[0]!, r.nodes[r.nodes.length - 1]!]
    let lengthM = 0
    for (let i = 1; i < r.nodes.length; i++) lengthM += metres(at(r.nodes[i - 1]!), at(r.nodes[i]!))
    let nodes: number[]
    if (a === b) {
      const pts = r.nodes.map((n) => ({ ...at(n), n }))
      nodes = (simplifyRing(pts, toleranceM) as typeof pts).map((p) => p.n)
    } else nodes = simplifyLine(r.nodes, at, toleranceM, between.get(edge(a, b))! > 1)
    return { nodes: nodes.map((n) => ids[n]!), areas: r.areas, lengthM }
  })

  return {
    arcs,
    rings: parts.map((own) =>
      own
        .map((ring) => {
          const out: number[] = []
          for (const { arc, forward } of ring) {
            const n = arcs[arc]!.nodes
            const seq = forward ? n : [...n].reverse()
            out.push(...(out.length ? seq.slice(1) : seq))
          }
          return out
        })
        .filter((ring) => ring.length >= 4),
    ),
    arcsOf: parts.map((own) => [...new Set(own.flat().map((p) => p.arc))]),
  }
}

/**
 * The outline of several areas together: the edges that exactly one of them uses, joined into
 * closed rings again. Rings may touch in a node; they never share an edge.
 */
export function unionRings(areas: readonly NodeArea[]): number[][] {
  const { index, ids } = numbered(areas)
  // Edge to how many times it is used, as numbers: Vietnam's wards have three million of them.
  const uses = new Map<number, number>()
  for (const area of areas)
    for (const ring of area.rings)
      for (let i = 1; i < ring.length; i++) {
        if (ring[i - 1] === ring[i]) continue
        const e = edge(index.get(ring[i - 1]!)!, index.get(ring[i]!)!)
        uses.set(e, (uses.get(e) ?? 0) + 1)
      }
  const next = new Map<number, Set<number>>()
  const link = (a: number, b: number) => {
    const s = next.get(a)
    if (s) s.add(b)
    else next.set(a, new Set([b]))
  }
  for (const [e, n] of uses)
    if (n === 1) {
      const a = ids[Math.floor(e / WIDTH)]!
      const b = ids[e % WIDTH]!
      link(a, b)
      link(b, a)
    }
  const out: number[][] = []
  for (const start of next.keys()) {
    while (next.get(start)!.size) {
      const path = [start]
      const seenAt = new Map([[start, 0]])
      for (;;) {
        const here = path[path.length - 1]!
        const to = next.get(here)!.values().next().value
        if (to === undefined) break // an open end: this piece closes nothing
        next.get(here)!.delete(to)
        next.get(to)!.delete(here)
        const at = seenAt.get(to)
        if (at === undefined) {
          seenAt.set(to, path.length)
          path.push(to)
          continue
        }
        // Back at a node of this path: that loop is a ring of its own.
        const ring = [...path.slice(at), to]
        if (ring.length >= 4) out.push(ring)
        for (const n of path.splice(at + 1)) seenAt.delete(n)
        if (path.length === 1) break
      }
    }
  }
  return out
}
