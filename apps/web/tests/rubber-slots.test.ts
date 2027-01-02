import { expect, test } from 'vitest'
import {
  axesOf,
  glide,
  held,
  landing,
  nearest,
  resist,
  speedOf,
  stretched,
  wayTo,
  type Slot,
} from '@/components/rubber/slots'

const row = (n: number): Slot[] =>
  Array.from({ length: n }, (_, i) => ({ x: [i * 100, i * 100 + 100], y: [0, 44] }))
const grid: Slot[] = [0, 1, 2, 3].map((i) => ({
  x: [(i % 2) * 100, (i % 2) * 100 + 100],
  y: [i < 2 ? 0 : 50, i < 2 ? 44 : 94],
}))
const still = { x: 0, y: 0 }

test('the thumb stretches over both neighbours, and over less of a longer way', () => {
  expect(stretched([0, 100], [100, 200], 1, false)).toEqual([0, 200])
  expect(stretched([100, 200], [0, 100], 1, false)).toEqual([0, 200])
  const [from, to] = stretched([0, 100], [400, 500], 4, false)
  expect([from, to]).toEqual([200, 500])
  // Over a corner it stays small: the slots beside the way are not chosen.
  expect(stretched([0, 100], [100, 200], 1, true)[0]).toBeCloseTo(70)
})

test('the way to a slot, and none when the thumb is there', () => {
  expect(wayTo([0, 100], [100, 200])).toBe(1)
  expect(wayTo([100, 200], [0, 100])).toBe(-1)
  expect(wayTo([0, 100], [0.2, 100.2])).toBe(0)
})

test('a held thumb follows, and is squeezed at either end without leaving the track', () => {
  expect(held(40, 100, [0, 300])).toEqual([40, 140])
  const left = held(-60, 100, [0, 300])
  expect(left[0]).toBe(0)
  expect(left[1]).toBeGreaterThan(0)
  expect(left[1]).toBeLessThan(100)
  const right = held(260, 100, [0, 300])
  expect(right[1]).toBe(300)
  expect(right[0]).toBeGreaterThan(200)
  expect(right[0]).toBeLessThan(300)
  // However far somebody pulls, something of it is left.
  expect(resist(100_000, 100)).toBeLessThan(100)
})

test('the speed is that of the last moments; a pause before letting go is no speed', () => {
  expect(speedOf([[0, 0], [50, 50], [100, 100]], 100)).toBeCloseTo(1000) // prettier-ignore
  expect(speedOf([[0, 0], [50, 50]], 400)).toBe(0) // prettier-ignore
  expect(speedOf([[0, 0]], 0)).toBe(0)
  expect(speedOf([], 0)).toBe(0)
})

test('let go at rest the thumb takes the nearest slot', () => {
  const slots = row(4)
  expect(landing(slots, 0, { x: [130, 230], y: [0, 44] }, still)).toEqual({ to: 1, flick: false })
  expect(landing(slots, 0, { x: [30, 130], y: [0, 44] }, still)).toEqual({ to: 0, flick: false })
  expect(nearest(slots, 1000, 0)).toBe(3)
})

test('a flick leaves its slot for the next one, but not the track', () => {
  const slots = row(4)
  const at = (i: number) => slots[i]!
  expect(landing(slots, 1, at(1), { x: 300, y: 0 })).toEqual({ to: 2, flick: true })
  expect(landing(slots, 1, at(1), { x: -300, y: 0 })).toEqual({ to: 0, flick: true })
  expect(landing(slots, 3, at(3), { x: 300, y: 0 }).to).toBe(3)
  expect(landing(slots, 0, at(0), { x: -300, y: 0 }).to).toBe(0)
  // A fast one glides on.
  expect(glide(6000)).toBeGreaterThan(glide(600))
  // In a grid it keeps its row.
  expect(landing(grid, 0, grid[0]!, { x: 300, y: 0 }).to).toBe(1)
  expect(landing(grid, 0, grid[0]!, { x: 0, y: 300 }).to).toBe(2)
  expect(landing(grid, 1, grid[1]!, { x: 300, y: 0 }).to).toBe(1)
})

test('a row, a column and a grid are told apart', () => {
  expect(axesOf(row(3))).toEqual(['x'])
  expect(axesOf(row(3).map((s) => ({ x: s.y, y: s.x })))).toEqual(['y'])
  expect(axesOf(grid)).toEqual(['x', 'y'])
  expect(axesOf(row(1))).toEqual([])
})
