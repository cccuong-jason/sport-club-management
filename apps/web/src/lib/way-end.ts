/*
 * Where the ball stands at the end of a way (ADR 0067): beside the pitch, not on it, on the side
 * that hides the least of the line, so its last stretch can be followed to the end.
 */

export type Px = { x: number; y: number }
export type PxBox = { left: number; top: number; right: number; bottom: number }

/** Between the end's dot and the ball. */
const GAP = 14
/** The line is looked at this often. */
const STEP = 4

const holds = (b: PxBox, p: Px) => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom
const meets = (a: PxBox, b: PxBox) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** How far from the pitch the marker's centre stands: above when nothing speaks against it. */
export function besideEnd(
  line: readonly Px[],
  end: Px,
  size: { w: number; h: number },
  room: PxBox,
  /** What is drawn over the map: the way back, the credits. */
  taken: readonly PxBox[] = [],
): [number, number] {
  const [x, y] = [size.w / 2 + GAP, size.h / 2 + GAP]
  const sides: [number, number][] = [
    [0, -y],
    [x, 0],
    [-x, 0],
    [0, y],
    [x, -y],
    [-x, -y],
    [x, y],
    [-x, y],
  ]
  const points = line.flatMap((p, i) => {
    const q = line[i + 1]
    if (!q) return [p]
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / STEP))
    return Array.from({ length: n }, (_, k) => ({
      x: p.x + ((q.x - p.x) * k) / n,
      y: p.y + ((q.y - p.y) * k) / n,
    }))
  })
  const cost = ([dx, dy]: [number, number]) => {
    const box = {
      left: end.x + dx - size.w / 2 - 4,
      right: end.x + dx + size.w / 2 + 4,
      top: end.y + dy - size.h / 2 - 4,
      bottom: end.y + dy + size.h / 2 + 4,
    }
    const out =
      box.left < room.left ||
      box.right > room.right ||
      box.top < room.top ||
      box.bottom > room.bottom
    return (
      points.filter((p) => holds(box, p)).length +
      (out ? 10_000 : 0) +
      taken.filter((t) => meets(box, t)).length * 10_000
    )
  }
  let best = sides[0]!
  for (const side of sides) if (cost(side) < cost(best)) best = side
  return best
}
