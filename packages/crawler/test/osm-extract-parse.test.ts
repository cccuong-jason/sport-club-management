import { describe, expect, test } from 'vitest'
import { compareRefs, parseExtract } from '../src/osm-extract/parse'
import {
  buildPbf,
  bytesOpener,
  chunkedOpener,
  ring,
  squareNodes,
  streamOpener,
  type PbfSpec,
} from './osm-extract-helpers'

const T_EDIT = 1_700_000_000 // 2023-11-14T22:13:20Z
const T_REPL = 1_765_000_000

/**
 * A small extract:
 *   node/900     point pitch (soccer, named), with a timestamp
 *   node/901     point sports centre, not football
 *   node/902     a park: ignored
 *   way/10       square pitch, nodes 1-4
 *   way/11       centre, nodes 11-14, name says football
 *   way/12       pitch with half its nodes missing (kept: 2 of 4 refs... see below)
 *   way/13       pitch whose nodes are all missing (missingGeometry)
 *   way/20, 21   untagged outer ways of relation/30
 *   relation/30  multipolygon pitch (futsal)
 *   relation/31  a route with a football tag: not a multipolygon, ignored
 *   relation/32  multipolygon pitch with only an inner member: ignored
 *   relation/33  multipolygon pitch whose member way the extract lacks (missingGeometry)
 */
function spec(over: Partial<PbfSpec> = {}): PbfSpec {
  return {
    sorted: true,
    replicationTimestamp: T_REPL,
    sequence: 4993,
    bbox: { left: 102, right: 110, top: 23.5, bottom: 8 },
    writingProgram: 'test-writer',
    nodes: [
      ...squareNodes(1, 10.7, 106.7, 40),
      ...squareNodes(11, 10.71, 106.71, 100),
      // way/12: nodes 21 and 22 exist, 23 and 24 do not.
      { id: 21, lat: 10.72, lng: 106.72 },
      { id: 22, lat: 10.7203, lng: 106.72 },
      ...squareNodes(41, 10.73, 106.73, 30),
      ...squareNodes(51, 10.7304, 106.73, 30),
      {
        id: 900,
        lat: 10.74,
        lng: 106.74,
        tags: { leisure: 'pitch', sport: 'soccer', name: 'Point Pitch' },
        timestamp: T_EDIT,
      },
      { id: 901, lat: 10.75, lng: 106.75, tags: { leisure: 'sports_centre', sport: 'swimming' } },
      { id: 902, lat: 10.76, lng: 106.76, tags: { leisure: 'park', sport: 'soccer' } },
    ],
    ways: [
      { id: 10, refs: ring(1), tags: { leisure: 'pitch', sport: 'soccer' }, timestamp: T_EDIT },
      { id: 11, refs: ring(11), tags: { leisure: 'sports_centre', name: 'Soccer Centre' } },
      { id: 12, refs: [21, 22, 23, 24], tags: { leisure: 'pitch', sport: 'futsal' } },
      { id: 13, refs: [97, 98, 99], tags: { leisure: 'pitch', sport: 'soccer' } },
      { id: 20, refs: ring(41) },
      { id: 21, refs: ring(51) },
      { id: 22, refs: [1, 2], tags: { highway: 'path' } },
    ],
    relations: [
      {
        id: 30,
        members: [
          { type: 'way', id: 20, role: 'outer' },
          { type: 'way', id: 21, role: '' },
          { type: 'node', id: 900, role: 'label' },
        ],
        tags: { type: 'multipolygon', leisure: 'pitch', sport: 'futsal' },
        timestamp: T_EDIT,
      },
      {
        id: 31,
        members: [{ type: 'way', id: 20, role: 'outer' }],
        tags: { type: 'route', leisure: 'pitch', sport: 'soccer' },
      },
      {
        id: 32,
        members: [{ type: 'way', id: 21, role: 'inner' }],
        tags: { type: 'multipolygon', leisure: 'pitch', sport: 'soccer' },
      },
      {
        id: 33,
        members: [{ type: 'way', id: 777, role: 'outer' }],
        tags: { type: 'multipolygon', leisure: 'pitch', sport: 'soccer' },
      },
    ],
    ...over,
  }
}

describe('parseExtract', () => {
  test('header, features in ref order, geometry and stats', async () => {
    const open = bytesOpener(await buildPbf(spec()))
    const r = await parseExtract(open)
    expect(r.header).toEqual({
      replicationTimestamp: new Date(T_REPL * 1000).toISOString(),
      sequence: 4993,
      bbox: { south: 8, west: 102, north: 23.5, east: 110 },
      writingProgram: 'test-writer',
    })
    expect(r.features.map((f) => f.ref)).toEqual([
      'node/900',
      'node/901',
      'way/10',
      'way/11',
      'way/12',
      'relation/30',
    ])
    const byRef = Object.fromEntries(r.features.map((f) => [f.ref, f]))
    expect(byRef['node/900']).toMatchObject({
      role: 'pitch',
      football: true,
      tags: { leisure: 'pitch', sport: 'soccer', name: 'Point Pitch' },
      geometry: { lat: 10.74, lng: 106.74, areaM2: null },
      timestamp: new Date(T_EDIT * 1000).toISOString(),
    })
    expect(byRef['node/901']).toMatchObject({ role: 'centre', football: false, timestamp: null })
    expect(byRef['way/10']!.geometry.areaM2).toBeGreaterThan(1550)
    expect(byRef['way/10']!.geometry.areaM2).toBeLessThan(1650)
    expect(byRef['way/10']!.timestamp).toBe(new Date(T_EDIT * 1000).toISOString())
    expect(byRef['way/11']).toMatchObject({ role: 'centre', football: true })
    // Half the nodes present: an open line of the two it has.
    expect(byRef['way/12']!.geometry).toMatchObject({ lat: 10.72015, lng: 106.72, areaM2: null })
    // Two outer ways of 30 x 30 m.
    expect(byRef['relation/30']!.geometry.areaM2).toBeGreaterThan(1750)
    expect(byRef['relation/30']!.geometry.areaM2).toBeLessThan(1850)
    expect(byRef['relation/30']!.timestamp).toBe(new Date(T_EDIT * 1000).toISOString())
    expect(r.stats).toEqual({
      passes: 3,
      nodes: 21,
      ways: 7,
      relations: 4,
      missingGeometry: 2,
      anchors: { streets: 0, landmarks: 0, localities: 0 },
    })
    expect(r.anchors).toEqual({ streets: [], landmarks: [], localities: [] })
    // Header read plus three passes.
    expect(open.opens).toBe(4)
  })

  test('plain (non-dense) nodes read the same, in one block, from a stream', async () => {
    const dense = await parseExtract(bytesOpener(await buildPbf(spec())))
    const plain = await parseExtract(
      streamOpener(await buildPbf(spec({ dense: false, oneBlock: true }))),
    )
    expect(plain.features).toEqual(dense.features)
    expect(plain.stats).toEqual(dense.stats)
  })

  test('an unsorted file reads to the end; a sorted one stops past the types a pass needs', async () => {
    const s = spec()
    const sortedBytes = await buildPbf(s)
    const unsortedBytes = await buildPbf({ ...s, sorted: false })
    const sorted = chunkedOpener(sortedBytes, 32)
    const unsorted = chunkedOpener(unsortedBytes, 32)
    const a = await parseExtract(sorted)
    const b = await parseExtract(unsorted)
    expect(a.features).toEqual(b.features)
    expect(a.stats.passes).toBe(3)
    // Pass 1 reads everything either way; pass 3 (nodes only) stops at the ways when sorted,
    // leaving the relations block unread.
    const chunks = (b: Uint8Array) => Math.ceil(b.length / 32)
    expect(sorted.pulled[1]).toBe(chunks(sortedBytes))
    expect(unsorted.pulled[3]).toBe(chunks(unsortedBytes))
    expect(sorted.pulled[3]!).toBeLessThan(chunks(sortedBytes))
  })

  test('a sorted file with every type in one block stops inside the block', async () => {
    const s = spec({ oneBlock: true })
    const r = await parseExtract(bytesOpener(await buildPbf(s)))
    const u = await parseExtract(bytesOpener(await buildPbf({ ...s, sorted: false })))
    expect(r.features).toEqual(u.features)
  })

  test('one pass when nothing matches; no header extras when absent', async () => {
    const r = await parseExtract(
      bytesOpener(
        await buildPbf({
          nodes: [{ id: 1, lat: 10, lng: 106, tags: { amenity: 'cafe' } }],
          ways: [{ id: 2, refs: [1], tags: { leisure: 'pitch', sport: 'tennis' } }],
        }),
      ),
    )
    expect(r.features).toEqual([])
    expect(r.stats).toMatchObject({ passes: 1, nodes: 1, ways: 1, relations: 0 })
    expect(r.header).toEqual({
      replicationTimestamp: null,
      sequence: null,
      bbox: null,
      writingProgram: null,
    })
  })

  test('a way pitch named as football with no sport, by the given phrases', async () => {
    const s: PbfSpec = {
      nodes: squareNodes(1, 10.7, 106.7, 40),
      ways: [{ id: 5, refs: ring(1), tags: { leisure: 'pitch', name: 'Pitch of Kicks' } }],
    }
    const none = await parseExtract(bytesOpener(await buildPbf(s)))
    expect(none.features).toEqual([])
    const some = await parseExtract(bytesOpener(await buildPbf(s)), {
      phrases: { include: ['kicks'], exclude: [] },
    })
    expect(some.features.map((f) => [f.ref, f.role])).toEqual([['way/5', 'pitch']])
    expect(some.stats.passes).toBe(2)
  })
})

describe('compareRefs', () => {
  test('node < way < relation, then numeric id, unknown types last', () => {
    const refs = ['relation/2', 'way/10', 'node/100', 'way/9', 'node/20', 'thing/1', 'relation/1']
    expect([...refs].sort(compareRefs)).toEqual([
      'node/20',
      'node/100',
      'way/9',
      'way/10',
      'relation/1',
      'relation/2',
      'thing/1',
    ])
    expect(compareRefs('way', 'way')).toBe(0)
  })
})

describe('parseExtract: anchors for generated labels (ADR 0040)', () => {
  /** A pitch at (10.7, 106.7) and named things around it, near and far. */
  const anchorSpec = (over: Partial<PbfSpec> = {}): PbfSpec => ({
    sorted: true,
    nodes: [
      ...squareNodes(1, 10.7, 106.7, 40),
      // A road 60 m north of the pitch (nodes 100-101) and one 3 km away (102-103).
      { id: 100, lat: 10.7 + 80 / 111_320, lng: 106.69 },
      { id: 101, lat: 10.7 + 80 / 111_320, lng: 106.71 },
      { id: 102, lat: 10.73, lng: 106.69 },
      { id: 103, lat: 10.73, lng: 106.71 },
      // A school ground (nodes 110-113, about 200 m east).
      ...squareNodes(110, 10.7, 106.702, 30),
      {
        id: 120,
        lat: 10.7,
        lng: 106.6985,
        tags: { amenity: 'place_of_worship', name: 'Old Pagoda' },
      },
      { id: 121, lat: 10.7, lng: 106.6988, tags: { shop: 'convenience', name: 'Corner Shop' } },
      { id: 122, lat: 10.71, lng: 106.7, tags: { place: 'village', name: 'River Village' } },
      { id: 123, lat: 10.9, lng: 106.7, tags: { amenity: 'school', name: 'Far School' } },
      { id: 124, lat: 10.7001, lng: 106.7001, tags: { amenity: 'school' } },
    ],
    ways: [
      { id: 10, refs: ring(1), tags: { leisure: 'pitch', sport: 'soccer' } },
      { id: 50, refs: [100, 101], tags: { highway: 'residential', name: 'Lotus Street' } },
      { id: 51, refs: [102, 103], tags: { highway: 'primary', name: 'Far Avenue' } },
      { id: 52, refs: [100, 999], tags: { highway: 'footway', name: 'Garden Path' } },
      { id: 53, refs: ring(110), tags: { amenity: 'school', name: 'Lotus School' } },
      { id: 54, refs: [998, 997], tags: { highway: 'service', name: 'Ghost Lane' } },
    ],
    ...over,
  })

  test('named roads, landmarks and localities within reach of a football object', async () => {
    const r = await parseExtract(bytesOpener(await buildPbf(anchorSpec())))
    expect(r.features.map((f) => f.ref)).toEqual(['way/10'])
    expect(r.anchors.streets.map((s) => [s.ref, s.name])).toEqual([['way/50', 'Lotus Street']])
    expect(r.anchors.landmarks.map((l) => [l.ref, l.name]).sort()).toEqual([
      ['node/120', 'Old Pagoda'],
      ['way/53', 'Lotus School'],
    ])
    expect(r.anchors.localities.map((l) => l.name)).toEqual(['River Village'])
    expect(r.stats.anchors).toEqual({ streets: 1, landmarks: 2, localities: 1 })
    // The school ground is its outline's mean point.
    const school = r.anchors.landmarks.find((l) => l.ref === 'way/53')!
    expect(school.lat).toBeCloseTo(10.7, 3)
  })

  test('an unsorted file finds the same anchors (ids looked up, not walked)', async () => {
    const spec = anchorSpec({ sorted: false })
    const shuffled = { ...spec, nodes: [...spec.nodes!].reverse(), ways: [...spec.ways!].reverse() }
    const a = await parseExtract(bytesOpener(await buildPbf(anchorSpec())))
    const b = await parseExtract(bytesOpener(await buildPbf(shuffled)))
    expect(b.anchors.streets).toEqual(a.anchors.streets)
    expect(b.anchors.landmarks.map((l) => l.ref).sort()).toEqual(
      a.anchors.landmarks.map((l) => l.ref).sort(),
    )
    expect(b.anchors.localities).toEqual(a.anchors.localities)
  })

  test('anchors can be switched off; no football object keeps none', async () => {
    const off = await parseExtract(bytesOpener(await buildPbf(anchorSpec())), { anchors: false })
    expect(off.anchors).toEqual({ streets: [], landmarks: [], localities: [] })
    const spec = anchorSpec()
    const none = await parseExtract(
      bytesOpener(await buildPbf({ ...spec, ways: spec.ways!.filter((w) => w.id !== 10) })),
    )
    expect(none.features).toEqual([])
    expect(none.anchors).toEqual({ streets: [], landmarks: [], localities: [] })
  })
})
