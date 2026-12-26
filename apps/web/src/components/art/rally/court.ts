import type { Point } from './play'
import { p } from '../things/markup'

/*
 * A court with depth, seen from its side. A place on the floor is how far along it is and how deep
 * (`d`): 1 where the players stand, smaller further back, larger towards us. Everything runs to one
 * point on the horizon.
 */

const n1 = (v: number) => (Math.round(v * 10) / 10).toString()
const poly = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}`

export type Ground = {
  /** A point of the floor, or `up` above it. */
  at: (x: number, d: number, up?: number) => Point
  line: (...points: (readonly [x: number, d: number, up?: number])[]) => string
  area: (...points: (readonly [x: number, d: number, up?: number])[]) => string
}

export function ground(horizon: number, vanish = 0): Ground {
  const at = (x: number, d: number, up = 0): Point => [
    vanish + (x - vanish) * d,
    horizon * (1 - d) - up * d,
  ]
  const line: Ground['line'] = (...points) => poly(points.map((q) => at(...q)))
  return { at, line, area: (...points) => `${line(...points)}Z` }
}

const FAR = 1400
/** The wall down to where the floor begins, a leaning beam of light, and the floor. */
export function hall(foot: number, light = 0): string {
  return (
    p('r-wall', `M${-FAR} -1200H${FAR}V${foot + 1}H${-FAR}Z`) +
    p('r-beam', `M${light + 150} -900H${light + 330}L${light + 40} ${foot}H${light - 130}Z`) +
    p('r-floor', `M${-FAR} ${foot}H${FAR}V900H${-FAR}Z`)
  )
}
/** A low wall of boards along the far side. */
export const boards = (foot: number, high: number, c = 'r-board') =>
  p(c, `M${-FAR} ${foot - high}H${FAR}V${foot}H${-FAR}Z`)

/** Straight stripes of a mown pitch. */
export function mown(g: Ground, far: number, near: number, wide = 150): string {
  let d = ''
  for (let x = -1200; x < 1200; x += wide * 2)
    d += g.area([x, far], [x + wide, far], [x + wide, near], [x, near])
  return p('r-mown', d)
}

/** A net across the court, from far to near: `x` along, between two heights. */
export function net(g: Ground, x: number, [far, near]: Point, [low, high]: Point, mesh = 9) {
  let d = ''
  const COLS = 16
  for (let i = 0; i <= COLS; i++) {
    const k = far + ((near - far) * i) / COLS
    d += g.line([x, k, low], [x, k, high])
  }
  for (let up = low; up <= high; up += mesh) d += g.line([x, far, up], [x, near, up])
  const tape = Math.max(5, (high - low) * 0.09)
  return (
    p('r-veil', g.area([x, far, low], [x, near, low], [x, near, high], [x, far, high])) +
    p('r-mesh', d) +
    p(
      'f-white',
      g.area([x, far, high - tape], [x, near, high - tape], [x, near, high], [x, far, high]),
    )
  )
}
/** An upright post of the net. */
export const post = (g: Ground, x: number, d: number, high: number, wide = 7) =>
  p(
    'r-post',
    g.area(
      [x - wide / 2, d, 0],
      [x + wide / 2, d, 0],
      [x + wide / 2, d, high],
      [x - wide / 2, d, high],
    ),
  )
