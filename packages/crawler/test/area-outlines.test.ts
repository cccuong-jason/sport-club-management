import { describe, expect, test } from 'vitest'
import { buildAreaOutlines } from '../src/osm-extract/area-outlines'
import { readWards } from '../src/osm-extract/ward-boundaries'
import type { WardUnit } from '../src/wards'
import { buildPbf, bytesOpener, testArea, type TestNode } from './osm-extract-helpers'

/*
 * Outlines for the map (ADR 0067): a made-up province of three units, one with a far island and one
 * OSM has not drawn, next to another province.
 */

const unit = (code: string, provinceId: string, name: string): WardUnit => ({
  code,
  provinceId,
  kind: 'commune',
  name,
})
const units = [
  unit('00001', 'ha-noi', 'Mot'),
  unit('00002', 'ha-noi', 'Hai'),
  unit('00003', 'ha-noi', 'Chua Ve'),
  unit('00004', 'bac-ninh', 'Bon'),
]
const at = new Map<number, { lat: number; lng: number }>()
/** Nodes of a row of squares: 1..5 along the south, 11..15 along the north. */
for (let i = 0; i < 5; i++) {
  at.set(1 + i, { lat: 21, lng: 105 + i * 0.05 })
  at.set(11 + i, { lat: 21.05, lng: 105 + i * 0.05 })
}
const square = (i: number) => [i, i + 1, i + 11, i + 10, i]
// The island: 2 degrees south, a fraction of the size.
;[
  [21, 19, 105],
  [22, 19, 105.002],
  [23, 19.002, 105.002],
].forEach(([n, lat, lng]) => at.set(n!, { lat: lat!, lng: lng! }))
const point = (n: number) => at.get(n)!

const wards = [
  { code: '00001', provinceId: 'ha-noi', rings: [square(1), [21, 22, 23, 21]] },
  { code: '00002', provinceId: 'ha-noi', rings: [square(2)] },
  { code: '00004', provinceId: 'bac-ninh', rings: [square(3)] },
]
const built = buildAreaOutlines({ md5: 'a'.repeat(32), wards, point }, units)

describe('buildAreaOutlines', () => {
  test('a unit OSM has not drawn has no outline: nothing is made up', () => {
    expect([...built.wards.keys()]).toEqual(['00001', '00002', '00004'])
  })

  test('GeoJSON polygons, closed, with the island as a polygon of its own', () => {
    const { polygons } = built.wards.get('00001')!
    expect(polygons).toHaveLength(2)
    for (const [ring] of polygons) expect(ring![0]).toEqual(ring!.at(-1))
    expect(polygons[0]![0]).toContainEqual([105, 21])
  })

  test('the frame is the main land, so a far island does not make it tiny', () => {
    expect(built.wards.get('00001')!.frame).toEqual({
      south: 21,
      west: 105,
      north: 21.05,
      east: 105.05,
    })
    expect(built.provinces.get('ha-noi')!.frame).toMatchObject({ south: 21, east: 105.1 })
  })

  test('neighbours share a border; their other borders are the faint lines', () => {
    const two = built.wards.get('00002')!
    expect([...two.neighbours].sort()).toEqual(['00001', '00004'])
    expect(built.wards.get('00004')!.neighbours).toEqual(['00002'])
    expect(two.around.length).toBeGreaterThan(0)
    // The line between two units is in the outline already.
    const shared = JSON.stringify([
      [105.05, 21],
      [105.05, 21.05],
    ])
    expect(two.around.map((l) => JSON.stringify(l))).not.toContain(shared)
  })

  test('a province is its units together, without the borders between them', () => {
    const p = built.provinces.get('ha-noi')!
    expect(p.polygons).toHaveLength(2)
    expect(p.polygons[0]!).toHaveLength(1)
    expect(p.neighbours).toEqual(['bac-ninh'])
    expect(p.around).toEqual([])
  })

  test('the small drawing is a path in its own box', () => {
    for (const s of [...built.wards.values(), ...built.provinces.values()]) {
      expect(s.mark.path).toMatch(/^M[\d LMZ]+Z$/)
      expect(Math.max(s.mark.width, s.mark.height)).toBe(100)
    }
  })
})

test('two units of one name go to the provinces whose borders they share', async () => {
  // Both twins stand inside both provinces' boxes: only who they touch tells them apart.
  const nodes: TestNode[] = []
  for (let i = 0; i < 6; i++) {
    nodes.push({ id: 1 + i, lat: 21, lng: 105 + i * 0.05 })
    nodes.push({ id: 11 + i, lat: 21.05, lng: 105 + i * 0.05 })
  }
  nodes.sort((a, b) => a.id - b.id)
  const squares = [1, 2, 4, 5]
  const names = ['Xa Mot', 'Xa Tan An', 'Xa Tan An', 'Xa Bon']
  const walls = [1, 2, 3, 4, 5, 6]
  const pbf = await buildPbf({
    sorted: true,
    nodes,
    ways: [
      ...walls.map((n) => ({ id: 100 + n, refs: [n, n + 10] })),
      ...squares.flatMap((n) => [
        { id: 200 + n, refs: [n, n + 1] },
        { id: 300 + n, refs: [n + 10, n + 11] },
      ]),
    ].sort((a, b) => a.id - b.id),
    relations: squares.map((n, i) => ({
      id: 1000 + i,
      members: [100 + n, 200 + n, 101 + n, 300 + n].map((id) => ({
        type: 'way' as const,
        id,
        role: 'outer',
      })),
      tags: {
        boundary: 'administrative',
        admin_level: '6',
        type: 'boundary',
        name: names[i]!,
      },
    })),
  })
  const box = { south: 20.5, west: 104, north: 21.5, east: 106 }
  const read = await readWards(bytesOpener(pbf), {
    md5: 'b'.repeat(32),
    units: [
      unit('00001', 'ha-noi', 'Mot'),
      unit('00002', 'ha-noi', 'Tan An'),
      unit('00003', 'bac-ninh', 'Tan An'),
      unit('00004', 'bac-ninh', 'Bon'),
    ],
    areas: [
      testArea('ha-noi', box, { kind: 'city' }),
      testArea('bac-ninh', box, { kind: 'province' }),
    ],
  })
  const lowest = (code: string) =>
    Math.min(...read.wards.find((w) => w.code === code)!.rings.flat())
  expect(lowest('00002')).toBe(2)
  expect(lowest('00003')).toBe(4)
})
