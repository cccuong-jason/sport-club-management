import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  boxAreaM2,
  boxContains,
  boxDistanceM,
  boxOf,
  boxRadiusM,
  combine,
  M_PER_DEG_LAT,
  ringGeometry,
  type Box,
  type Point,
} from '../src/osm-extract/geometry'
import { offset, squareGeometry } from './osm-extract-helpers'

const base = { lat: 10.75, lng: 106.7 }

/** A closed rectangle ring of w x h metres from base. */
function rect(w: number, h: number, at: Point = base): Point[] {
  const a = at
  const b = offset(at, 0, w)
  const c = offset(at, h, w)
  const d = offset(at, h, 0)
  return [a, b, c, d, a]
}

describe('boxOf', () => {
  test('bounds of the points', () => {
    expect(
      boxOf([
        { lat: 1, lng: 5 },
        { lat: -2, lng: 7 },
        { lat: 3, lng: 6 },
      ]),
    ).toEqual({ south: -2, west: 5, north: 3, east: 7 })
  })
})

describe('ringGeometry', () => {
  test('null without points', () => {
    expect(ringGeometry([])).toBeNull()
  })
  test('a closed rectangle: centroid at its middle, area in m2', () => {
    const g = ringGeometry(rect(40, 20))!
    const mid = offset(base, 10, 20)
    expect(g.lat).toBeCloseTo(mid.lat, 6)
    expect(g.lng).toBeCloseTo(mid.lng, 6)
    expect(g.areaM2).toBeGreaterThan(790)
    expect(g.areaM2).toBeLessThan(810)
  })
  test('winding order does not change the area', () => {
    const cw = ringGeometry([...rect(30, 30)].reverse())!
    const ccw = ringGeometry(rect(30, 30))!
    expect(cw.areaM2).toBe(ccw.areaM2)
    expect(cw.lat).toBeCloseTo(ccw.lat, 7)
  })
  test('an open line gets the mean of its points and no area', () => {
    const g = ringGeometry([
      { lat: 10, lng: 106 },
      { lat: 10.2, lng: 106.4 },
    ])!
    expect(g).toEqual({
      lat: 10.1,
      lng: 106.2,
      bbox: { south: 10, west: 106, north: 10.2, east: 106.4 },
      areaM2: null,
    })
  })
  test('a closed ring with no area falls back to the mean of distinct points', () => {
    const p = { lat: 10, lng: 106 }
    const q = { lat: 10.001, lng: 106 }
    const g = ringGeometry([p, q, p, p])!
    expect(g.areaM2).toBeNull()
    expect(g.lat).toBeCloseTo((10 + 10.001 + 10) / 3, 7)
  })
  test('a single point', () => {
    expect(ringGeometry([base])).toMatchObject({ ...base, areaM2: null })
  })
  test('property: the centroid of a convex ring lies inside its box', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 5, max: 400 }),
        fc.integer({ min: 5, max: 400 }),
        fc.double({ min: 8, max: 23, noNaN: true }),
        fc.double({ min: 102, max: 110, noNaN: true }),
        (w, h, lat, lng) => {
          const g = ringGeometry(rect(w, h, { lat, lng }))!
          expect(boxContains(g.bbox, g, 0.01)).toBe(true)
          expect(Math.abs(g.areaM2! - w * h) / (w * h)).toBeLessThan(0.01)
        },
      ),
    )
  })
})

describe('combine', () => {
  test('null for nothing, the part itself for one', () => {
    expect(combine([])).toBeNull()
    const g = squareGeometry(10, 106, 20)
    expect(combine([g])).toBe(g)
  })
  test('area-weighted centroid, union box and summed area', () => {
    const a = squareGeometry(10, 106, 10) // 100 m2
    const b = squareGeometry(10.001, 106, 30) // 900 m2
    const c = combine([a, b])!
    expect(c.areaM2).toBe(1000)
    expect(c.lat).toBeCloseTo(10 * 0.1 + 10.001 * 0.9, 7)
    expect(c.bbox.south).toBe(a.bbox.south)
    expect(c.bbox.north).toBe(b.bbox.north)
  })
  test('parts without area: plain mean, no area; mixed: weighted by the sized ones, no total', () => {
    const p = squareGeometry(10, 106, 0)
    const q = squareGeometry(10.002, 106.002, 0)
    expect(combine([p, q])).toMatchObject({ lat: 10.001, lng: 106.001, areaM2: null })
    const sized = squareGeometry(10.004, 106, 20)
    const mixed = combine([p, sized])!
    expect(mixed.lat).toBeCloseTo(10.004, 7)
    expect(mixed.areaM2).toBeNull()
  })
})

describe('boxes', () => {
  const box: Box = { south: 10, west: 106, north: 10.001, east: 106.001 }
  test('distance 0 when overlapping or touching', () => {
    expect(boxDistanceM(box, box)).toBe(0)
    expect(boxDistanceM(box, { south: 10.001, west: 106.001, north: 10.002, east: 106.002 })).toBe(
      0,
    )
  })
  test('distance north and east in metres', () => {
    const north = { south: 10.002, west: 106, north: 10.003, east: 106.001 }
    expect(boxDistanceM(box, north)).toBeCloseTo(0.001 * M_PER_DEG_LAT, 3)
    expect(boxDistanceM(north, box)).toBeCloseTo(0.001 * M_PER_DEG_LAT, 3)
    const east = { south: 10, west: 106.002, north: 10.001, east: 106.003 }
    const d = boxDistanceM(box, east)
    expect(d).toBeGreaterThan(105)
    expect(d).toBeLessThan(111)
  })
  test('contains with a margin', () => {
    const p = offset({ lat: 10.001, lng: 106.0005 }, 5, 0)
    expect(boxContains(box, p)).toBe(false)
    expect(boxContains(box, p, 10)).toBe(true)
    expect(boxContains(box, { lat: 10.0005, lng: 106.0005 })).toBe(true)
  })
  test('area and radius', () => {
    const g = squareGeometry(10, 106, 100)
    expect(boxAreaM2(g.bbox)).toBeCloseTo(10_000, -1)
    expect(boxRadiusM(g.bbox)).toBeCloseTo(Math.SQRT2 * 50, 0)
  })
  test('property: within m of a box is inside it widened by m; beyond sqrt(2) m is outside', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 8, max: 23, noNaN: true }),
        fc.double({ min: 102, max: 110, noNaN: true }),
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: -800, max: 800 }),
        fc.integer({ min: -800, max: 800 }),
        fc.integer({ min: 1, max: 300 }),
        (lat, lng, side, dn, de, margin) => {
          const b = squareGeometry(lat, lng, side).bbox
          const p = offset({ lat, lng }, dn, de)
          const d = boxDistanceM(b, { south: p.lat, west: p.lng, north: p.lat, east: p.lng })
          if (d < margin * 0.98) expect(boxContains(b, p, margin)).toBe(true)
          // The widened box is a rectangle: near a corner a point up to sqrt(2) * margin away is in.
          if (d > margin * Math.SQRT2 * 1.02) expect(boxContains(b, p, margin)).toBe(false)
          if (boxContains(b, p)) expect(d).toBe(0)
        },
      ),
    )
  })
})
