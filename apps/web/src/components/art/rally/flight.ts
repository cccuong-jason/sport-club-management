import { clamp, ease, mix } from '../pose'
import { BALL_R, reachOf, riseAt, type BallAt, type Play, type Point } from './play'
import { OPENS } from './clock'

/*
 * From one play to the next, in pixels of the banner. The struck ball comes at the viewer, large, and
 * goes on to whoever plays it next. The slanted edge behind which the next court opens passes the
 * ball where it is largest: on one side of the edge it is the old ball, on the other the new one.
 */

/** Where a play's units are in the banner: its zero point, and how large a unit is. */
export type View = { x: number; y: number; u: number }
/** `logo` is where the logo ends, right and below: it stands in the top left corner. */
export type Box = { w: number; h: number; logo?: Point }
/** The ball in pixels: its middle, its scale and its turn. */
export type InAir = { x: number; y: number; k: number; turn: number }

/** How much of the banner the ball takes when it is nearest. */
const NEAR = 0.52
const SPIN = 420
/** Room between a ball and the logo, and over how far a ball makes way for it. */
const ROOM = 4
const YIELD = 70

const put = (v: View, [x, y]: Point): Point => [v.x + x * v.u, v.y + y * v.u]

/** A way between two points with a speed at each end. */
const way = (a: number, va: number, b: number, vb: number, t: number, k: number) => {
  const [k2, k3] = [k * k, k * k * k]
  return (
    a * (2 * k3 - 3 * k2 + 1) +
    va * t * (k3 - 2 * k2 + k) +
    b * (3 * k2 - 2 * k3) +
    vb * t * (k3 - k2)
  )
}
/** A shuttle flies with its cork first; at `c` it is on its way from `a` to `b`. */
const heading = (a: InAir, b: InAir) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI

/** In a play's own hands. */
const held = (p: Play, v: View, c: number): InAir => {
  const b: BallAt = p.fly(clamp(c, p.arrive, p.contact))
  const [x, y] = put(v, b.at)
  return { x, y, k: p.size * v.u, turn: b.turn }
}

/** How much lower a ball has to fly to pass below the logo; it begins before it is there. */
function under({ logo }: Box, x: number, y: number, reach: number): number {
  if (!logo) return 0
  const r = reach + ROOM
  return Math.max(0, logo[1] + r - y) * ease(clamp((logo[0] + r + YIELD - x) / YIELD))
}

/** On its way from `a` to `b`, `c` seconds after it was struck. `va` and `vb` are the cameras at the
 * strike and at the arrival. */
export function flying(a: Play, va: View, b: Play, vb: View, box: Box, c: number): InAir {
  const from = held(a, va, a.contact)
  const to = held(b, vb, b.arrive)
  const t = b.arrive
  const k = clamp(c / t)
  const near = (NEAR * Math.min(box.h, box.w * 0.8)) / (2 * BALL_R)
  const swell = Math.sin(Math.PI * k ** 0.92) ** 2
  // Near, it is in the middle: it never leaves the banner while it is large.
  const pull = swell * 0.72
  const x = mix(way(from.x, a.leave[0] * va.u, to.x, b.enter[0] * vb.u, t, k), box.w / 2, pull)
  const y = mix(way(from.y, a.leave[1] * va.u, to.y, b.enter[1] * vb.u, t, k), box.h * 0.55, pull)
  const size = mix(mix(from.k, to.k, k), near, swell)
  // While the edge passes, both balls are seen.
  const reach = Math.max(reachOf(a.ball), reachOf(b.ball))
  return {
    x,
    y: y + under(box, x, y, size * reach),
    k: size,
    turn: to.turn - a.goes * SPIN * (t - c),
  }
}

export type Seen = {
  ball: InAir
  /** How far the next court is open: where the edge crosses the middle, in pixels; null when done. */
  edge: number | null
}

/** The whole banner at second `c` of play `b`, whose ball came from `a`. */
export function look(
  a: Play,
  va: View,
  b: Play,
  vb: (c: number) => View,
  box: Box,
  c: number,
): Seen {
  const [from, to] = [OPENS[0] * b.arrive, OPENS[1] * b.arrive]
  const at = (s: number) =>
    s < b.arrive ? flying(a, va, b, vb(b.arrive), box, s) : held(b, vb(s), s)
  const ball = at(c)
  if (b.ball === 'shuttle' || (a.ball === 'shuttle' && c < b.arrive))
    ball.turn = heading(at(Math.max(0, c - 0.02)), at(Math.min(c, b.contact - 0.02) + 0.02))
  if (c >= to) return { ball, edge: null }
  const k = ease(clamp((c - from) / (to - from)))
  const slack = lean(box) / 2 + 12
  const [start, end] = a.goes > 0 ? [-slack, box.w + slack] : [box.w + slack, -slack]
  // Half way it is at the ball.
  const edge = mix(start, end, k) + (ball.x - box.w / 2) * (4 * k * (1 - k)) ** 2
  return { ball, edge }
}

/** The edge leans like everything of ours; this much across over the banner's height. */
export const LEAN = 14
export const lean = (box: Box) => box.h * Math.tan((LEAN * Math.PI) / 180)

/** The camera of a play at a second: only the low strip's goes up. */
export const cameraAt = (p: Play, v: View, c: number, strip: boolean): View =>
  strip ? { ...v, y: v.y - riseAt(p, c) * v.u } : v
