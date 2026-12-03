import { describe, expect, test } from 'vitest'
import { Area, findArea, gridCells, loadAreas, pointInPolygon } from '../src/area'

const area = (over: Partial<Area> = {}) =>
  Area.parse({
    id: 'test-area',
    name: 'Test',
    bbox: { south: 10.7, west: 106.7, north: 10.72, east: 106.72 },
    cellSizeKm: 1,
    ...over,
  })

describe('areas config', () => {
  test('the shipped config parses and ids are unique', () => {
    const areas = loadAreas()
    expect(areas.length).toBeGreaterThan(0)
    expect(findArea(areas, 'hcmc-district-7')?.cellSizeKm).toBe(1.5)
    expect(findArea(areas, 'nowhere')).toBeNull()
  })

  test('rejects an inverted bbox, a bad cron and duplicate ids', () => {
    expect(() => area({ bbox: { south: 11, west: 106, north: 10, east: 107 } })).toThrow()
    expect(() => area({ recrawl: { osm: 'weekly' } })).toThrow()
    const a = { id: 'x1', name: 'X', bbox: { south: 1, west: 1, north: 2, east: 2 } }
    expect(() => loadAreas({ areas: [a, a] })).toThrow(/unique/)
  })
})

describe('gridCells', () => {
  test('covers the bbox with cells of about the requested size', () => {
    const a = area()
    const cells = gridCells(a)
    // 0.02 deg lat is ~2.2 km and 0.02 deg lng at 10.7N is ~2.2 km: 3 x 3 cells of 1 km.
    expect(cells).toHaveLength(9)
    const minS = Math.min(...cells.map((c) => c.bbox.south))
    const maxN = Math.max(...cells.map((c) => c.bbox.north))
    const maxE = Math.max(...cells.map((c) => c.bbox.east))
    expect(minS).toBeCloseTo(10.7, 9)
    expect(maxN).toBeCloseTo(10.72, 9)
    expect(maxE).toBeCloseTo(106.72, 9)
    expect(new Set(cells.map((c) => c.index)).size).toBe(9)
  })

  test('a small area is one cell', () => {
    const cells = gridCells(area({ cellSizeKm: 10 }))
    expect(cells).toHaveLength(1)
    expect(cells[0]!.center.lat).toBeCloseTo(10.71, 9)
  })

  test('cells outside the polygon are dropped', () => {
    // Triangle over the south-west half of the bbox.
    const polygon: [number, number][] = [
      [10.7, 106.7],
      [10.7, 106.72],
      [10.72, 106.7],
    ]
    const all = gridCells(area())
    const inside = gridCells(area({ polygon }))
    expect(inside.length).toBeLessThan(all.length)
    expect(inside.length).toBeGreaterThan(0)
    expect(inside.some((c) => c.bbox.south > 10.715 && c.bbox.west > 106.715)).toBe(false)
  })

  test('the shipped district grid has a sane number of cells', () => {
    const d7 = findArea(loadAreas(), 'hcmc-district-7')!
    const n = gridCells(d7).length
    expect(n).toBeGreaterThan(5)
    expect(n).toBeLessThan(60)
  })
})

describe('pointInPolygon', () => {
  const square: [number, number][] = [
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 0],
  ]
  test('inside and outside', () => {
    expect(pointInPolygon(0.5, 0.5, square)).toBe(true)
    expect(pointInPolygon(1.5, 0.5, square)).toBe(false)
  })
})
