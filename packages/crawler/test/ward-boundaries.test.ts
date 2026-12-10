import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { Point } from '../src/osm-extract/geometry'
import {
  joinRings,
  parseWardShapes,
  simplifyRing,
  unitName,
  wardBoundaries,
  wardShapesFor,
  WARD_SHAPES_FORMAT,
  type WardShapesFile,
} from '../src/osm-extract/ward-boundaries'
import type { WardUnit } from '../src/wards'
import { buildPbf, bytesOpener, testArea, type TestNode } from './osm-extract-helpers'

/*
 * Ward outlines from the OSM extract (ADR 0047). Vietnamese spellings from code points.
 */

const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

const MD5 = 'a'.repeat(32)
const units: WardUnit[] = [
  { code: '00001', provinceId: 'ha-noi', kind: 'ward', name: vi('Ho{e0}n Ki{1ebf}m') },
  { code: '00002', provinceId: 'ha-noi', kind: 'commune', name: 'Tan An' },
  { code: '00003', provinceId: 'bac-ninh', kind: 'commune', name: 'Tan An' },
  { code: '00004', provinceId: 'ha-noi', kind: 'ward', name: 'Dup' },
]
const areas = [
  testArea('ha-noi', { south: 20.5, west: 105.2, north: 21.4, east: 106.0 }, { kind: 'city' }),
  testArea(
    'bac-ninh',
    { south: 21.0, west: 106.0, north: 21.5, east: 106.6 },
    { kind: 'province' },
  ),
]

describe('unitName', () => {
  test('kind from the leading word, the name as written', () => {
    expect(unitName(vi('Ph{1b0}{1edd}ng Ho{e0}n Ki{1ebf}m'))).toEqual({
      kind: 'ward',
      name: vi('Ho{e0}n Ki{1ebf}m'),
    })
    expect(unitName(vi('X{e3} T{e2}n An'))).toEqual({ kind: 'commune', name: vi('T{e2}n An') })
    expect(unitName(vi('{110}{1eb7}c khu C{f4}n {110}{1ea3}o'))).toMatchObject({
      kind: 'special_zone',
    })
    expect(unitName(vi('Qu{1ead}n 1'))).toBeNull()
  })
})

describe('joinRings', () => {
  test('joins open ways by shared ends, reversing where needed; drops what does not close', () => {
    expect(
      joinRings([
        [1, 2, 3],
        [5, 4, 3], // reversed
        [5, 6, 1],
        [10, 11], // dangling
      ]),
    ).toEqual([[1, 2, 3, 4, 5, 6, 1]])
    expect(joinRings([[7, 8, 9, 7]])).toEqual([[7, 8, 9, 7]])
  })
})

describe('simplifyRing', () => {
  test('drops points closer than the tolerance to the line, keeps the ring closed', () => {
    const pts: Point[] = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.001 },
      { lat: 0.000001, lng: 0.002 }, // 0.1 m off the edge
      { lat: 0, lng: 0.003 },
      { lat: 0.003, lng: 0.003 },
      { lat: 0.003, lng: 0 },
      { lat: 0, lng: 0 },
    ]
    const out = simplifyRing(pts, 5)
    expect(out).toHaveLength(5)
    expect(out[0]).toEqual(out[out.length - 1])
  })
})

/** A square outline of `sideDeg` with its south-west corner at (lat, lng), as one closed way. */
function square(firstNode: number, lat: number, lng: number, sideDeg: number): TestNode[] {
  return [
    { id: firstNode, lat, lng },
    { id: firstNode + 1, lat, lng: lng + sideDeg },
    { id: firstNode + 2, lat: lat + sideDeg, lng: lng + sideDeg },
    { id: firstNode + 3, lat: lat + sideDeg, lng },
  ]
}
const closed = (n: number) => [n, n + 1, n + 2, n + 3, n]
const boundary = (name: string) => ({
  boundary: 'administrative',
  admin_level: '6',
  type: 'boundary',
  name,
})

async function fixture() {
  return buildPbf({
    sorted: true,
    nodes: [
      ...square(1, 21.0, 105.8, 0.02), // Hoan Kiem, with a hole
      ...square(11, 21.005, 105.805, 0.005), // the hole
      ...square(21, 21.1, 105.5, 0.02), // Tan An in Ha Noi
      ...square(31, 21.2, 106.3, 0.02), // Tan An in Bac Ninh
      ...square(41, 21.3, 105.3, 0.01), // Dup, drawn twice
      ...square(51, 21.35, 105.35, 0.01),
    ],
    ways: [
      { id: 100, refs: [1, 2, 3] },
      { id: 101, refs: [3, 4, 1] },
      { id: 102, refs: closed(11) },
      { id: 103, refs: closed(21) },
      { id: 104, refs: closed(31) },
      { id: 105, refs: closed(41) },
      { id: 106, refs: closed(51) },
      { id: 107, refs: [1, 2] }, // a member of a level-8 relation only
    ],
    relations: [
      {
        id: 1000,
        members: [
          { type: 'way', id: 100, role: 'outer' },
          { type: 'way', id: 101, role: 'outer' },
          { type: 'way', id: 102, role: 'inner' },
        ],
        tags: boundary(vi('Ph{1b0}{1edd}ng Ho{e0}n Ki{1ebf}m')),
      },
      { id: 1001, members: [{ type: 'way', id: 103, role: 'outer' }], tags: boundary('Xa Tan An') },
      { id: 1002, members: [{ type: 'way', id: 104, role: 'outer' }], tags: boundary('Xa Tan An') },
      {
        id: 1003,
        members: [{ type: 'way', id: 105, role: 'outer' }],
        tags: boundary('Phuong Dup'),
      },
      {
        id: 1004,
        members: [{ type: 'way', id: 106, role: 'outer' }],
        tags: boundary('Phuong Dup'),
      },
      {
        id: 1005,
        members: [{ type: 'way', id: 103, role: 'outer' }],
        tags: { ...boundary('Phuong Nowhere') },
      },
      {
        id: 1006,
        members: [{ type: 'way', id: 107, role: 'outer' }],
        tags: { ...boundary('Phuong Old'), admin_level: '8' },
      },
    ],
  })
}

describe('parseWardShapes', () => {
  test('matches outlines to units by kind, name and province; drops twins and unknowns', async () => {
    const file = await parseWardShapes(bytesOpener(await fixture()), {
      md5: MD5,
      units,
      areas,
      toleranceM: 0,
    })
    expect(file).toMatchObject({ format: WARD_SHAPES_FORMAT, md5: MD5 })
    expect(file.shapes.map((s) => [s.code, s.ref])).toEqual([
      ['00001', 'relation/1000'],
      ['00002', 'relation/1001'],
      ['00003', 'relation/1002'],
    ])
    expect(file.shapes[0]!.rings).toHaveLength(2) // outer joined from two ways, and the hole
    expect(file.stats).toEqual({
      relations: 6,
      matched: 3,
      unmatched: ['relation/1005 ward Nowhere'],
      duplicates: 2,
      missingGeometry: 0,
    })
  })

  test('unitAt: inside, in the hole, too near the edge, outside', async () => {
    const file = await parseWardShapes(bytesOpener(await fixture()), {
      md5: MD5,
      units,
      areas,
      toleranceM: 0,
    })
    const b = wardBoundaries(file, units)
    expect(b).toMatchObject({ size: 3, md5: MD5 })
    expect(b.unitAt({ lat: 21.015, lng: 105.815 }, 20)?.code).toBe('00001')
    expect(b.unitAt({ lat: 21.0075, lng: 105.8075 }, 20)).toBeNull() // in the hole
    // 11 m inside the west edge: fine with a 5 m margin, not with 20 m.
    expect(b.unitAt({ lat: 21.015, lng: 105.8001 }, 5)?.code).toBe('00001')
    expect(b.unitAt({ lat: 21.015, lng: 105.8001 }, 20)).toBeNull()
    expect(b.unitAt({ lat: 21.21, lng: 106.31 }, 20)?.code).toBe('00003')
    expect(b.unitAt({ lat: 22, lng: 107 }, 0)).toBeNull()
  })

  test('two outlines holding one point answer nothing', () => {
    const ring = [21, 105, 21, 105.1, 21.1, 105.1, 21.1, 105, 21, 105]
    const file: WardShapesFile = {
      format: WARD_SHAPES_FORMAT,
      md5: MD5,
      toleranceM: 0,
      stats: { relations: 2, matched: 2, unmatched: [], duplicates: 0, missingGeometry: 0 },
      shapes: [
        { code: '00001', ref: 'relation/1', rings: [ring] },
        { code: '00002', ref: 'relation/2', rings: [ring] },
      ],
    }
    expect(wardBoundaries(file, units).unitAt({ lat: 21.05, lng: 105.05 }, 0)).toBeNull()
  })
})

describe('wardShapesFor', () => {
  let dir: string | null = null
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = null
  })

  test('null before any extract; built once, then read back; older outlines removed', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ward-shapes-'))
    expect(await wardShapesFor(dir, { units, areas })).toBeNull()
    const bytes = await fixture()
    await writeFile(join(dir, 'extract.json'), JSON.stringify({ file: 'x.osm.pbf', md5: MD5 }))
    expect(await wardShapesFor(dir, { units, areas })).toBeNull() // no file yet
    await writeFile(join(dir, 'x.osm.pbf'), bytes)
    await writeFile(join(dir, `ward-shapes-${'b'.repeat(32)}.json`), '{}')
    const opener = bytesOpener(bytes)
    const first = await wardShapesFor(dir, { units, areas, open: () => opener })
    expect(first?.shapes).toHaveLength(3)
    expect(opener.opens).toBe(3) // relations, ways, nodes
    const again = await wardShapesFor(dir, { units, areas, open: () => opener })
    expect(again).toEqual(first)
    expect(opener.opens).toBe(3)
    expect((await readdir(dir)).filter((n) => n.startsWith('ward-shapes-'))).toEqual([
      `ward-shapes-${MD5}.json`,
    ])
  })
})
