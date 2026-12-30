import { describe, expect, test } from 'vitest'
import {
  apartM,
  byFairness,
  CELL_DEG,
  MAX_MARGIN_M,
  minutesOf,
  nextMarginM,
  searchBox,
  shortlist,
  straightM,
} from '../../src/meeting-point/domain'

/* Which venue is fair (ADR 0077): pure rules. */

const fair = (id: string, ...costs: number[]) => ({ item: { id }, costs })
const order = (...list: ReturnType<typeof fair>[]) => list.sort(byFairness).map((f) => f.item.id)

describe('byFairness', () => {
  test('the longest trip first, whatever the total', () => {
    expect(order(fair('total-low', 2, 21), fair('even', 20, 20))).toEqual(['even', 'total-low'])
  })
  test('then the total, then a fixed order', () => {
    expect(order(fair('b', 20, 15), fair('a', 20, 15), fair('c', 9, 20))).toEqual(['c', 'a', 'b'])
  })
})

test('distances and minutes', () => {
  expect(
    straightM({ lat: 10.7769, lng: 106.7009 }, { lat: 21.0285, lng: 105.8542 }) / 1000,
  ).toBeCloseTo(1143, -1)
  expect(apartM([{ lat: 10, lng: 106 }])).toBe(0)
  expect(apartM([0, 1, 3].map((d) => ({ lat: 10 + d / 100, lng: 106 })))).toBeCloseTo(3336, -1)
  expect([0, 29, 100, 3600].map(minutesOf)).toEqual([1, 1, 2, 60])
})

describe('shortlist', () => {
  const venue = (i: number, lng = 106.7) => ({ id: `v${i}`, lat: 10.7 + i / 100_000, lng })
  test('short lists whole', () => {
    expect(shortlist([venue(1), venue(2)], 4)).toHaveLength(2)
  })
  test('half the best, then the best that stand elsewhere', () => {
    const crowd = Array.from({ length: 50 }, (_, i) => venue(i))
    const across = venue(50, 106.75)
    const picked = shortlist([...crowd, across], 8)
    expect(picked).toHaveLength(8)
    expect(new Set(picked).size).toBe(8)
    expect(picked.slice(0, 4)).toEqual(crowd.slice(0, 4))
    expect(picked).toContain(across)
  })
})

describe('where venues are looked for', () => {
  const starts = [
    { lat: 10.73, lng: 106.64 },
    { lat: 10.81, lng: 106.71 },
  ]
  test('whole cells, so the read names nobody', () => {
    const b = searchBox(starts, 5_000)
    for (const v of Object.values(b)) expect(v / CELL_DEG).toBeCloseTo(Math.round(v / CELL_DEG), 9)
    expect(b.minLat).toBeLessThanOrEqual(10.73 - 0.04)
    expect(b.maxLng).toBeGreaterThanOrEqual(106.71 + 0.04)
  })
  test('further out only while a venue outside could still be fairer', () => {
    const three = (cost: number) => [1, 2, cost].map((c, i) => fair(`v${i}`, c, c))
    expect(nextMarginM(5_000, three(40))).toBeNull()
    expect(nextMarginM(5_000, three(90))).toBe(9_050)
    expect(nextMarginM(5_000, three(40).slice(0, 2))).toBe(15_000)
    expect(nextMarginM(30_000, [])).toBe(MAX_MARGIN_M)
    expect(nextMarginM(MAX_MARGIN_M, [])).toBeNull()
  })
})
