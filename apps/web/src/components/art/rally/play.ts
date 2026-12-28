import { figure, type Joints, type Person } from '../body'
import { actor, type Actor, type Layer } from '../draw'
import { ease, mix } from '../pose'
import type { Ball } from '../things/balls'

/*
 * The sign-in banner's rally (ADR 0068): one ball goes through every sport. A play is one sport's
 * turn: its court, its people and what they do as functions of seconds, and where the ball is.
 * Second 0 is the moment the ball left the play before; at `arrive` it is in this play's hands, at
 * `contact` it is struck for the last time and leaves for the next one.
 * Units are the figures': an adult is about 215 high and stands on y = 0.
 */

export type Point = readonly [x: number, y: number]

/** What is seen: the world's point `at` stands at `on` (0 to 1 across and down); the picture is at
 * least `w` by `h` units. On a narrow phone `at` stands no less than `from` pixels across, right of
 * the logo. */
export type Cam = { at: Point; on: Point; w: number; h: number; from?: number }

/** How far a ball reaches from its middle, as drawn: a shuttle's feathers are long. */
export const reachOf = (ball: Ball) => (ball === 'shuttle' ? 22 : BALL_R)

export type BallAt = { at: Point; turn: number }

export type Play = {
  sport: string
  /** Where the struck ball goes: right or left. */
  goes: 1 | -1
  ball: Ball
  /** How big the ball is drawn. */
  size: number
  /** A low strip on a phone, a tall panel on a desktop. */
  wide: Cam
  tall: Cam
  /** How much lower the low strip's camera looks, by the second: it goes up with a jump and down again. */
  rise?: readonly (readonly [at: number, by: number])[]
  /** Colour tokens of the wall and the floor. */
  wall: string
  floor: string
  /** What never moves: the court. */
  court: string
  layers: Layer[]
  arrive: number
  contact: number
  /** Where the ball is from `arrive` to `contact`. */
  fly: (c: number) => BallAt
  /** Its speed when it comes in and when it is struck, in units a second. */
  enter: Point
  leave: Point
}

/** The struck ball and who struck it stand still for this long: the weight of the hit. */
export const HOLD = 0.09
/** Half of what a ball of size 1 takes, about. */
export const BALL_R = 13

const RAD = Math.PI / 180

export type Tip = (c: number, reach: number) => Point
/** A person of a play, and where in the picture a thing they hold is. */
export function player(a: Actor & { who: Person }): { layer: Layer; tip: Tip; joints: At } {
  const layer = actor(a)
  const jointsAt = (c: number) =>
    figure(a.who, a.pose(c, c), c, { held: a.held, open: a.open }).joints
  return {
    layer,
    joints: (c, of) => layer.scene(of(jointsAt(c)), c),
    tip: (c, reach) => {
      const { hand, grip } = jointsAt(c)
      return layer.scene(
        [hand[0] + Math.sin(grip * RAD) * reach, hand[1] + Math.cos(grip * RAD) * reach],
        c,
      )
    },
  }
}
type At = (c: number, of: (j: Joints) => Point) => Point

const n1 = (v: number) => v.toFixed(1)
/** The trail of a fast hand or racket, between two reaches, from a second to another. */
export function swoosh(tip: Tip, [r0, r1]: Point, from: number, to: number): Layer {
  const STEP = 1 / 90
  const LONG = 8
  const known = new Map<number, readonly [Point, Point]>()
  const at = (i: number) => {
    let v = known.get(i)
    if (!v) known.set(i, (v = [tip(i * STEP, r0), tip(i * STEP, r1)]))
    return v
  }
  return {
    draw: (c) => {
      const last = Math.min(c, to)
      const late = Math.max(0, c - to) / STEP
      const n = c <= from ? 0 : Math.min(LONG, (last - from) / STEP) - late
      if (n < 1) return { parts: [{ c: 'swoosh', d: 'M0 0', o: 0 }] }
      const end = Math.round(last / STEP)
      const back: Point[] = []
      const out: Point[] = []
      for (let i = 0; i <= n; i++) {
        const [a, b] = at(end - i)
        const thin = (i / n) * 0.5
        out.push([b[0] + (a[0] - b[0]) * thin, b[1] + (a[1] - b[1]) * thin])
        back.push([a[0] + (b[0] - a[0]) * thin, a[1] + (b[1] - a[1]) * thin])
      }
      const d = [...out, ...back.reverse()].map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')
      return { parts: [{ c: 'swoosh', d: `M${d}Z`, o: 1 }] }
    },
  }
}

/** A straight way from one point to another, bent up by `high`, between two seconds. */
export const arc =
  (from: Point, to: Point, high: number, t0: number, t1: number) => (c: number) => {
    const k = Math.max(0, Math.min(1, (c - t0) / (t1 - t0)))
    return [
      from[0] + (to[0] - from[0]) * k,
      from[1] + (to[1] - from[1]) * k - 4 * high * k * (1 - k),
    ] as const
  }
/** The speed of such a way at its start. */
export const speed = (from: Point, to: Point, high: number, seconds: number): Point => [
  (to[0] - from[0]) / seconds,
  (to[1] - from[1] - 4 * high) / seconds,
]

/** How much lower the camera looks at a moment; nothing at the contact, which the server draws. */
export function riseAt({ rise }: Pick<Play, 'rise'>, c: number): number {
  if (!rise) return 0
  const i = rise.findIndex(([at]) => at > c)
  if (i < 0) return rise.at(-1)![1]
  if (i === 0) return rise[0]![1]
  const [[t0, a], [t1, b]] = [rise[i - 1]!, rise[i]!]
  return mix(a, b, ease((c - t0) / (t1 - t0)))
}
