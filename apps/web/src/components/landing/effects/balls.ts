import type { FinderSport } from '@/lib/finder'
import { clamp } from './stage'

/*
 * Balls on the changing room's bench (ADR 0081). Pure: positions, speeds and bounces in the picture's own
 * units, no elements, so the rules are tested without a page.
 */

/** How a ball behaves. `r` is its radius in metres or so, `low` how much of that is under its middle. */
type Kind = { r: number; bounce: number; roll: number; low: number; flat?: true }
export const KINDS: Record<FinderSport, Kind> = {
  football: { r: 0.36, bounce: 0.62, roll: 0.55, low: 1 },
  badminton: { r: 0.24, bounce: 0.22, roll: 3.2, low: 0.52, flat: true },
  pickleball: { r: 0.2, bounce: 0.66, roll: 0.6, low: 1 },
  basketball: { r: 0.39, bounce: 0.74, roll: 0.5, low: 1 },
  tennis: { r: 0.15, bounce: 0.7, roll: 0.8, low: 1 },
  volleyball: { r: 0.35, bounce: 0.68, roll: 0.5, low: 1 },
  futsal: { r: 0.34, bounce: 0.45, roll: 0.7, low: 1 },
  table_tennis: { r: 0.33, bounce: 0.25, roll: 3.2, low: 0.62, flat: true },
}

export type Ball = {
  sport: FinderSport
  x: number
  y: number
  vx: number
  vy: number
  r: number
  /** From its middle to the bench when it lies there. */
  low: number
  turn: number
  spin: number
  /** On its way out: no wall holds it. */
  out: boolean
  /** When the pointer last kicked it. */
  kicked: number
}

export type Box = { left: number; right: number; top: number; bottom: number }
export type Space = {
  floor: number
  unit: number
  left: number
  right: number
  /** The small lead text. Balls bounce off it, so it can always be read. */
  words: Box | null
}

export const makeBall = (
  sport: FinderSport,
  unit: number,
  at: Partial<Ball> & { x: number; y: number },
  size = 1,
): Ball => {
  const r = KINDS[sport].r * unit * size
  return {
    sport,
    vx: 0,
    vy: 0,
    turn: 0,
    spin: 0,
    out: false,
    kicked: 0,
    ...at,
    r,
    low: KINDS[sport].low * r,
  }
}

/** Where too little room is left under the words for this ball, they stand on the bench like a wall. */
export function wordsFor(ball: Pick<Ball, 'r' | 'low'>, { words, floor }: Space): Box | null {
  if (!words) return null
  return floor - ball.low - ball.r < words.bottom ? { ...words, bottom: Infinity } : words
}

/** Moves a ball out of the words; it comes back from them more slowly. */
export function keepOffWords(ball: Ball, space: Space): void {
  const box = wordsFor(ball, space)
  if (!box) return
  const nearX = clamp(ball.x, box.left, box.right)
  const nearY = clamp(ball.y, box.top, box.bottom)
  let [nx, ny] = [ball.x - nearX, ball.y - nearY]
  const distance = Math.hypot(nx, ny)
  if (distance >= ball.r) return
  if (distance > 0) {
    nx /= distance
    ny /= distance
    ball.x = nearX + nx * ball.r
    ball.y = nearY + ny * ball.r
  } else {
    // Its middle is inside: out by the nearest side.
    const sides = [
      { by: ball.x - box.left, nx: -1, ny: 0 },
      { by: box.right - ball.x, nx: 1, ny: 0 },
      { by: ball.y - box.top, nx: 0, ny: -1 },
      { by: box.bottom - ball.y, nx: 0, ny: 1 },
    ]
    const side = sides.reduce((a, b) => (b.by < a.by ? b : a))
    ;({ nx, ny } = side)
    ball.x += nx * (side.by + ball.r)
    ball.y += ny * (side.by + ball.r)
  }
  const into = ball.vx * nx + ball.vy * ny
  if (into < 0) {
    ball.vx -= 1.6 * into * nx
    ball.vy -= 1.6 * into * ny
  }
}

/** One small step in time. `held` follows the pointer instead; `landed` hears every real bounce. */
export function stepBalls(
  balls: readonly Ball[],
  space: Space,
  dt: number,
  held: Ball | null,
  landed: (ball: Ball) => void,
): void {
  const { floor, unit, left, right } = space
  for (const b of balls) {
    if (b === held) continue
    const kind = KINDS[b.sport]
    b.vy += unit * 13 * dt
    b.x += b.vx * dt
    b.y += b.vy * dt
    keepOffWords(b, space)
    const rest = floor - b.low
    if (b.y > rest) {
      b.y = rest
      if (Math.abs(b.vy) > unit * 0.7) {
        b.vy = -b.vy * kind.bounce
        landed(b)
      } else b.vy = 0
      b.vx *= Math.exp(-dt * kind.roll)
      b.spin = b.vx / b.r
      if (kind.flat && Math.abs(b.vx) < unit * 0.9) {
        // A shuttle and a bat come to lie on their side.
        const whole = Math.PI * 2
        b.turn += (Math.round(b.turn / whole) * whole - b.turn) * Math.min(1, dt * 7)
        b.spin = 0
      }
    }
    b.turn += b.spin * dt
    if (b.out) continue
    if (b.x < left + b.r && b.vx < 0) {
      b.x = left + b.r
      b.vx *= -0.7
    }
    if (b.x > right - b.r && b.vx > 0) {
      b.x = right - b.r
      b.vx *= -0.7
    }
  }
  for (const [i, a] of balls.entries())
    for (const b of balls.slice(i + 1)) {
      if (a.out || b.out) continue
      const [dx, dy] = [b.x - a.x, b.y - a.y]
      const distance = Math.hypot(dx, dy) || 1
      const overlap = (a.r + b.r) * 0.96 - distance
      if (overlap <= 0) continue
      const [nx, ny] = [dx / distance, dy / distance]
      const [ma, mb] = [a.r * a.r, b.r * b.r]
      if (a !== held) {
        a.x -= (nx * overlap * mb) / (ma + mb)
        a.y -= (ny * overlap * mb) / (ma + mb)
      }
      if (b !== held) {
        b.x += (nx * overlap * ma) / (ma + mb)
        b.y += (ny * overlap * ma) / (ma + mb)
      }
      const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
      if (speed >= 0) continue
      const push = (-1.55 * speed) / (1 / ma + 1 / mb)
      a.vx -= (push * nx) / ma
      a.vy -= (push * ny) / ma
      b.vx += (push * nx) / mb
      b.vy += (push * ny) / mb
    }
}
