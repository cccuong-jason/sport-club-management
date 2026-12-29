import { describe, expect, test } from 'vitest'
import { besideEnd, type Px } from '@/lib/way-end'

const size = { w: 60, h: 80 }
const room = { left: 0, top: 0, right: 400, bottom: 400 }
const end = { x: 200, y: 200 }
const from = (p: Px) => besideEnd([p, end], end, size, room)

describe('the ball at the end of a way', () => {
  test('stands above the pitch, or beside it when the way comes from above', () => {
    expect(from({ x: 200, y: 390 })[1]).toBeLessThan(0)
    const [dx, dy] = from({ x: 200, y: 10 })
    expect([Math.abs(dx) > 0, dy]).toEqual([true, 0])
  })

  test.each([
    { x: 200, y: 10 },
    { x: 390, y: 200 },
    { x: 10, y: 190 },
    { x: 210, y: 390 },
    { x: 20, y: 20 },
  ])('never covers the end or the last stretch from %o', (p) => {
    const [dx, dy] = from(p)
    for (let k = 0; k <= 1; k += 0.01) {
      const q = { x: p.x + (end.x - p.x) * k, y: p.y + (end.y - p.y) * k }
      const inside =
        Math.abs(q.x - end.x - dx) < size.w / 2 && Math.abs(q.y - end.y - dy) < size.h / 2
      expect(inside).toBe(false)
    }
  })

  test('stays in the picture and off what lies over the map', () => {
    const top = { x: 200, y: 30 }
    expect(besideEnd([{ x: 200, y: 390 }, top], top, size, room)[1]).toBeGreaterThanOrEqual(0)
    const back = { left: 160, right: 240, top: 60, bottom: 190 }
    expect(besideEnd([{ x: 200, y: 390 }, end], end, size, room, [back])).not.toEqual([0, -54])
  })
})
