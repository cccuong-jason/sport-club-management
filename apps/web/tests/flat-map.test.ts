import { describe, expect, test } from 'vitest'
import {
  curve,
  flatStyle,
  insideOf,
  landData,
  polygonsOf,
  shapeAt,
  stepOf,
  waysData,
  type FlatColors,
  type Shape,
} from '@/lib/flat-map'

/* The plain map of wards (ADR 0077): drawings back in their place. */

const shape = (code: string, path: string, s = 10, w = 106): Shape => ({
  code,
  frame: { minLat: s, minLng: w, maxLat: s + 0.1, maxLng: w + 0.05 },
  // Taller than wide, as a frame of that size is.
  mark: { path, width: 49, height: 100 },
})
const whole = shape('1', 'M0 0L49 0L49 100L0 100Z')

test('a drawing fills its frame, whatever its size', () => {
  const [[ring]] = polygonsOf(whole) as [[[number, number][]]]
  const lng = ring.map((p) => p[0])
  const lat = ring.map((p) => p[1])
  expect(Math.min(...lng)).toBeCloseTo(106, 6)
  expect(Math.max(...lng)).toBeCloseTo(106.05, 3)
  expect([Math.min(...lat), Math.max(...lat)]).toEqual([10, 10.1])
  expect(ring[0]).toEqual(ring.at(-1))
})

test('a ring inside another is a hole; one beside it is land of its own', () => {
  const holed = shape(
    '2',
    'M0 0L49 0L49 60L0 60ZM10 10L30 10L30 30L10 30ZM0 80L49 80L49 100L0 100Z',
  )
  expect(polygonsOf(holed).map((p) => p.length)).toEqual([2, 1])
  const inHole = { lat: 10.08, lng: 106.02 }
  expect(shapeAt([holed], inHole)).toBeNull()
  expect(shapeAt([whole], inHole)).toBe(whole)
  expect(shapeAt([holed], { lat: 10.01, lng: 106.02 })).toBe(holed)
})

test('the ward a point lies in, not a neighbour whose frame it is in', () => {
  const half = shape('3', 'M0 0L49 100L0 100Z')
  const other = shape('4', 'M0 0L49 0L49 100Z')
  expect(shapeAt([half, other], { lat: 10.08, lng: 106.04 })).toBe(other)
  expect(shapeAt([half, other], { lat: 10.02, lng: 106.01 })).toBe(half)
  expect(shapeAt([half, other], { lat: 11, lng: 106.01 })).toBeNull()
})

test('a number stands on the land of a crescent, not in its bay', () => {
  const crescent = shape('5', 'M0 0L49 0L49 12L12 12L12 88L49 88L49 100L0 100Z')
  expect(shapeAt([crescent], insideOf(crescent))).toBe(crescent)
})

test('four depths: one game, two, three, more', () => {
  expect([1, 2, 3, 4, 40].map(stepOf)).toEqual([1, 2, 3, 4, 4])
})

describe('what the map draws', () => {
  const colors = new Proxy({} as FlatColors, { get: (_, k) => `c:${String(k)}` })
  test('land around lies under the wards; a way ends where it should', () => {
    const { features } = landData([
      { ...whole, step: 2 },
      { ...whole, far: true },
    ])
    expect(features.map((f) => f.properties)).toEqual([
      { step: 0, chosen: false, far: true },
      { step: 2, chosen: false, far: false },
    ])
    const [from, to] = [
      { lat: 10, lng: 106 },
      { lat: 10.1, lng: 106.1 },
    ]
    const points = curve(from, to)
    expect(points[0]).toEqual([106, 10])
    expect(points.at(-1)![0]).toBeCloseTo(106.1, 9)
    expect(waysData([{ points, color: 'person-2' }], colors).features[0]!.properties).toEqual({
      color: 'c:person-2',
    })
  })
  test('nothing comes from another host', () => {
    const style = flatStyle(colors, [whole], [])
    expect(JSON.stringify(style)).not.toMatch(/https?:/)
    expect(style.glyphs).toBeUndefined()
  })
})
