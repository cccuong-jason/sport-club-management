import { describe, expect, test } from 'vitest'
import { gapsOf } from '../src/osm-extract/area-outlines'
import { buildTopology, unionRings, type NodeArea } from '../src/osm-extract/topology'

/*
 * Shared borders (ADR 0067) on a grid: node 100 * row + column, 0.01 degrees apart. The border
 * between two squares wiggles, so simplifying it differently on each side would show.
 */

const wiggle = (n: number) => ((n * 7919) % 13) / 1e5
const point = (n: number) => ({
  lat: 10 + Math.floor(n / 100) * 0.001 + wiggle(n),
  lng: 106 + (n % 100) * 0.001 + wiggle(n + 1),
})
const at = (row: number, col: number) => row * 100 + col

/** The rectangle of grid nodes, every node on its sides included. */
function rect(r0: number, c0: number, r1: number, c1: number, reverse = false): number[] {
  const ring: number[] = []
  for (let c = c0; c < c1; c++) ring.push(at(r0, c))
  for (let r = r0; r < r1; r++) ring.push(at(r, c1))
  for (let c = c1; c > c0; c--) ring.push(at(r1, c))
  for (let r = r1; r >= r0; r--) ring.push(at(r, c0))
  return reverse ? ring.reverse() : ring
}

const west: NodeArea = { id: 'west', rings: [rect(0, 0, 20, 10)] }
const east: NodeArea = { id: 'east', rings: [rect(0, 10, 20, 20, true)] }
const north: NodeArea = { id: 'north', rings: [rect(20, 0, 30, 20)] }

const edges = (ring: readonly number[]) =>
  ring.slice(1).map((n, i) => [ring[i]!, n].sort((a, b) => a - b).join('|'))

describe('buildTopology', () => {
  test('neighbours get the very same simplified border, drawn in either sense', () => {
    const topo = buildTopology([west, east, north], point, 5)
    const [w, e, n] = topo.rings.map((rings) => new Set(edges(rings[0]!)))
    const shared = topo.arcs.filter((a) => a.areas.length === 2)
    expect(shared).toHaveLength(3)
    for (const arc of shared) {
      const line = edges(arc.nodes)
      const sides = arc.areas.map((i) => [w!, e!, n!][i]!)
      for (const side of sides) for (const s of line) expect(side.has(s)).toBe(true)
    }
    // Simplified, and still closed.
    for (const rings of topo.rings) {
      expect(rings[0]!.length).toBeLessThan(40)
      expect(rings[0]![0]).toBe(rings[0]!.at(-1))
    }
    // No edge belongs to three areas.
    expect(Math.max(...topo.arcs.map((a) => a.areas.length))).toBe(2)
  })

  test('the corner where three areas meet stays, whatever the tolerance', () => {
    const topo = buildTopology([west, east, north], point, 10_000)
    for (const rings of topo.rings) expect(rings[0]).toContain(at(20, 10))
  })

  test('an area inside another: its ring is the hole, node for node', () => {
    const inner = rect(5, 5, 10, 10)
    const topo = buildTopology(
      [
        { id: 'outer', rings: [rect(0, 0, 20, 20), inner] },
        { id: 'inner', rings: [[...inner].reverse()] },
      ],
      point,
      5,
    )
    expect(new Set(edges(topo.rings[0]![1]!))).toEqual(new Set(edges(topo.rings[1]![0]!)))
  })
})

describe('unionRings', () => {
  test('a province is the edges one unit uses: inner borders go', () => {
    const [ring, ...rest] = unionRings([west, east, north])
    expect(rest).toEqual([])
    expect(new Set(edges(ring!))).toEqual(new Set(edges(rect(0, 0, 30, 20))))
  })

  test('an island and a hole are rings of their own', () => {
    const hole = rect(5, 4, 10, 9)
    const rings = unionRings([
      { id: 'a', rings: [rect(0, 0, 20, 10), hole] },
      { id: 'island', rings: [rect(40, 0, 45, 5)] },
    ])
    expect(rings.map((r) => r.length).sort((a, b) => a - b)).toEqual([21, 21, 61])
  })
})

describe('gapsOf', () => {
  // A square of four units around one that nobody drew.
  const around = (p: [string, string, string, string]) => [
    { code: '1', provinceId: p[0], rings: [rect(0, 0, 10, 30)] },
    { code: '2', provinceId: p[1], rings: [rect(20, 0, 30, 30)] },
    { code: '3', provinceId: p[2], rings: [rect(10, 0, 20, 10)] },
    { code: '4', provinceId: p[3], rings: [rect(10, 20, 20, 30)] },
  ]
  test('land every neighbour has drawn around goes to the one province missing a unit', () => {
    const gaps = gapsOf(around(['x', 'x', 'y', 'x']), new Set(['x', 'z']), point)
    expect([...gaps.keys()]).toEqual(['x'])
    expect(new Set(edges(gaps.get('x')![0]!))).toEqual(new Set(edges(rect(10, 10, 20, 20))))
  })
  test('nobody gets it when no province misses a unit, or two do', () => {
    expect(gapsOf(around(['x', 'x', 'y', 'x']), new Set(['z']), point).size).toBe(0)
    expect(gapsOf(around(['x', 'x', 'y', 'x']), new Set(['x', 'y']), point).size).toBe(0)
  })
})
