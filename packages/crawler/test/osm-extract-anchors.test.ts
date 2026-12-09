import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  anchorFinder,
  anchorKindOf,
  anchorName,
  anchorsNear,
  boxLineM,
  boxPointM,
  boxSegmentM,
  DEFAULT_ANCHOR_OPTIONS,
  type AnchorContext,
  type NamedLine,
  type NamedPoint,
} from '../src/osm-extract/anchors'
import { M_PER_DEG_LAT, type Box, type Point } from '../src/osm-extract/geometry'
import { offset, squareGeometry } from './osm-extract-helpers'

const C: Point = { lat: 10.75, lng: 106.7 }
/** A 40 m square pitch centred on C. */
const pitch = squareGeometry(C.lat, C.lng, 40)
const at = (northM: number, eastM: number) => offset(C, northM, eastM)

const street = (ref: string, name: string, points: Point[]): NamedLine => ({ ref, name, points })
const point = (ref: string, name: string, p: Point): NamedPoint => ({ ref, name, ...p })
const empty: AnchorContext = { streets: [], landmarks: [], localities: [] }

describe('anchorName and anchorKindOf', () => {
  test('the name, trimmed, collapsed; else name:vi; too short or too long is no name', () => {
    expect(anchorName({ name: '  Main   Road ' })).toBe('Main Road')
    expect(anchorName({ 'name:vi': 'Market' })).toBe('Market')
    expect(anchorName({ name: 'x' })).toBeNull()
    expect(anchorName({ name: 'y'.repeat(121) })).toBeNull()
    expect(anchorName({})).toBeNull()
  })

  test('roads people name places by are streets; motorways and paths are not', () => {
    for (const h of ['primary', 'residential', 'service', 'living_street', 'trunk']) {
      expect(anchorKindOf({ highway: h, name: 'Some Road' }), h).toBe('street')
    }
    for (const h of ['motorway', 'path', 'footway', 'track', 'cycleway']) {
      expect(anchorKindOf({ highway: h, name: 'Some Road' }), h).toBeNull()
    }
  })

  test('stable public places are landmarks; shops and cafes are not', () => {
    expect(anchorKindOf({ amenity: 'school', name: 'North School' })).toBe('landmark')
    expect(anchorKindOf({ amenity: 'place_of_worship', name: 'Pagoda' })).toBe('landmark')
    expect(anchorKindOf({ leisure: 'park', name: 'Lake Park' })).toBe('landmark')
    expect(anchorKindOf({ historic: 'monument', name: 'Monument' })).toBe('landmark')
    expect(anchorKindOf({ railway: 'station', name: 'Central' })).toBe('landmark')
    expect(anchorKindOf({ shop: 'convenience', name: 'Corner Shop' })).toBeNull()
    expect(anchorKindOf({ amenity: 'cafe', name: 'Cafe' })).toBeNull()
  })

  test('localities, and nothing without a name or for football objects', () => {
    expect(anchorKindOf({ place: 'village', name: 'East Village' })).toBe('locality')
    expect(anchorKindOf({ place: 'hamlet', name: 'Hamlet Two' })).toBe('locality')
    expect(anchorKindOf({ place: 'country', name: 'Vietnam' })).toBeNull()
    expect(anchorKindOf({ amenity: 'school' })).toBeNull()
    expect(anchorKindOf({ leisure: 'pitch', name: 'Pitch', highway: 'service' })).toBeNull()
    expect(anchorKindOf({ leisure: 'sports_centre', name: 'Centre' })).toBeNull()
  })
})

describe('distances', () => {
  const box: Box = pitch.bbox

  test('a point inside or on the box is 0; outside, the gap to the nearest side', () => {
    expect(boxPointM(box, C)).toBe(0)
    expect(boxPointM(box, at(20, 0))).toBeLessThan(0.5)
    expect(boxPointM(box, at(120, 0))).toBeCloseTo(100, 0)
    // Diagonal: hypot of both gaps.
    expect(boxPointM(box, at(50, 50))).toBeCloseTo(Math.hypot(30, 30), 0)
  })

  test('a segment crossing the box, ending inside it or running past it', () => {
    expect(boxSegmentM(box, at(0, -100), at(0, 100))).toBe(0) // crosses
    expect(boxSegmentM(box, C, at(0, 300))).toBe(0) // starts inside
    expect(boxSegmentM(box, at(70, -300), at(70, 300))).toBeCloseTo(50, 0) // runs along
    expect(boxSegmentM(box, at(300, 300), at(500, 500))).toBeCloseTo(Math.hypot(280, 280), -1)
    // A zero-length segment is a point.
    expect(boxSegmentM(box, at(70, 0), at(70, 0))).toBeCloseTo(50, 0)
  })

  test('a line is as near as its nearest segment; a single point is a point', () => {
    const line = [at(500, -500), at(500, 500), at(60, 500), at(60, -500)]
    expect(boxLineM(box, line)).toBeCloseTo(40, 0)
    expect(boxLineM(box, [at(0, 60)])).toBeCloseTo(40, 0)
  })

  test('distance is symmetric in the segment direction', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -400, max: 400 }),
        fc.integer({ min: -400, max: 400 }),
        fc.integer({ min: -400, max: 400 }),
        fc.integer({ min: -400, max: 400 }),
        (a, b, c, d) => {
          const p = at(a, b)
          const q = at(c, d)
          expect(boxSegmentM(box, p, q)).toBeCloseTo(boxSegmentM(box, q, p), 6)
          // Never further than either end.
          expect(boxSegmentM(box, p, q)).toBeLessThanOrEqual(boxPointM(box, p) + 1e-6)
          expect(boxSegmentM(box, p, q)).toBeLessThanOrEqual(boxPointM(box, q) + 1e-6)
        },
      ),
    )
  })
})

describe('anchorFinder', () => {
  test('nearest of each kind within its reach, with the distance from the box', () => {
    const find = anchorFinder({
      streets: [
        street('way/1', 'Near Road', [at(80, -300), at(80, 300)]),
        street('way/2', 'Far Road', [at(400, -300), at(400, 300)]),
      ],
      landmarks: [
        point('node/3', 'Old School', at(0, 250)),
        point('node/4', 'Big Market', at(0, 600)),
      ],
      localities: [point('node/5', 'Riverside', at(2000, 0))],
    })
    const a = find(pitch)
    expect(a.street).toEqual({ kind: 'street', ref: 'way/1', name: 'Near Road', distanceM: 60 })
    expect(a.landmark).toEqual({
      kind: 'landmark',
      ref: 'node/3',
      name: 'Old School',
      distanceM: 230,
    })
    expect(a.locality).toMatchObject({ ref: 'node/5', name: 'Riverside', distanceM: 1980 })
  })

  test('nothing within reach: nulls', () => {
    const find = anchorFinder({
      streets: [street('way/1', 'Far Road', [at(1000, -50), at(1000, 50)])],
      landmarks: [point('node/3', 'Far School', at(0, 900))],
      localities: [point('node/5', 'Far Village', at(9000, 0))],
    })
    expect(find(pitch)).toEqual({ street: null, landmark: null, locality: null })
    expect(anchorFinder(empty)(pitch)).toEqual({ street: null, landmark: null, locality: null })
  })

  test('the reach is configurable', () => {
    const ctx: AnchorContext = {
      ...empty,
      streets: [street('way/1', 'Road', [at(250, -50), at(250, 50)])],
    }
    expect(anchorFinder(ctx)(pitch).street).toBeNull()
    expect(
      anchorFinder(ctx, { ...DEFAULT_ANCHOR_OPTIONS, streetM: 300 })(pitch).street,
    ).toMatchObject({ name: 'Road', distanceM: 230 })
  })

  test('ties go to the name, then the ref, whatever the input order', () => {
    const a = point('node/9', 'Beta Temple', at(0, 120))
    const b = point('node/8', 'Alpha Temple', at(0, -120))
    const c = point('node/7', 'Alpha Temple', at(120, 0))
    for (const order of [
      [a, b, c],
      [c, b, a],
      [b, a, c],
    ]) {
      expect(anchorFinder({ ...empty, landmarks: order })(pitch).landmark).toMatchObject({
        ref: 'node/7',
        name: 'Alpha Temple',
      })
    }
  })

  test('a long road crossing many grid cells is still found', () => {
    const long = street('way/1', 'National Road', [at(50, -40_000), at(50, 40_000)])
    expect(anchorFinder({ ...empty, streets: [long] })(pitch).street).toMatchObject({
      distanceM: 30,
    })
  })

  test('property: the result does not depend on the order of the anchors', () => {
    const arbPoint = fc.record({
      n: fc.integer({ min: -400, max: 400 }),
      e: fc.integer({ min: -400, max: 400 }),
      name: fc.constantFrom('A', 'B', 'C'),
      id: fc.integer({ min: 1, max: 50 }),
    })
    fc.assert(
      fc.property(
        fc.array(arbPoint, { maxLength: 12 }),
        fc.array(fc.tuple(arbPoint, arbPoint), { maxLength: 8 }),
        fc.integer(),
        (points, segments, seed) => {
          const landmarks = points.map((p) => point(`node/${p.id}`, `L${p.name}`, at(p.n, p.e)))
          const streets = segments.map(([p, q]) =>
            street(`way/${p.id}`, `S${p.name}`, [at(p.n, p.e), at(q.n, q.e)]),
          )
          const shuffle = <T>(list: T[]) =>
            list
              .map((v, i) => ({ v, k: Math.sin(seed + i * 7919) }))
              .sort((x, y) => x.k - y.k)
              .map((x) => x.v)
          const one = anchorFinder({ streets, landmarks, localities: landmarks })(pitch)
          const two = anchorFinder({
            streets: shuffle(streets),
            landmarks: shuffle(landmarks),
            localities: shuffle(landmarks),
          })(pitch)
          expect(two).toEqual(one)
        },
      ),
    )
  })
})

describe('anchorsNear', () => {
  test('keeps only what a football object can reach; roads are cut to their near pieces', () => {
    const far: Point = { lat: C.lat + 0.5, lng: C.lng }
    const road = street('way/1', 'Long Road', [
      at(60, -3000),
      at(60, -2000),
      at(60, -100),
      at(60, 100),
      at(60, 2000),
      at(60, 3000),
    ])
    const ctx: AnchorContext = {
      streets: [road, street('way/2', 'Elsewhere', [far, { lat: far.lat, lng: far.lng + 0.01 }])],
      landmarks: [point('node/1', 'Near', at(0, 200)), point('node/2', 'Far', far)],
      localities: [point('node/3', 'Village', at(0, 2500)), point('node/4', 'Too far', far)],
    }
    const kept = anchorsNear(ctx, [pitch.bbox])
    expect(kept.landmarks.map((l) => l.ref)).toEqual(['node/1'])
    expect(kept.localities.map((l) => l.ref)).toEqual(['node/3'])
    // The two end pieces of the long road are out of reach (over 150 m from the pitch).
    expect(kept.streets).toEqual([
      street('way/1', 'Long Road', [at(60, -2000), at(60, -100)]),
      street('way/1', 'Long Road', [at(60, -100), at(60, 100)]),
      street('way/1', 'Long Road', [at(60, 100), at(60, 2000)]),
    ])
    // What the finder sees after the cut equals what it sees on the whole road.
    expect(anchorFinder(kept)(pitch).street).toEqual(anchorFinder(ctx)(pitch).street)
  })

  test('a one-point road is kept as a point; no boxes keep nothing', () => {
    const ctx: AnchorContext = { ...empty, streets: [street('way/1', 'Stub', [at(50, 0)])] }
    expect(anchorsNear(ctx, [pitch.bbox]).streets).toHaveLength(1)
    expect(anchorsNear(ctx, [])).toEqual(empty)
  })

  test('metres per degree used in the tests match the module', () => {
    expect(M_PER_DEG_LAT).toBe(111_320)
  })
})
