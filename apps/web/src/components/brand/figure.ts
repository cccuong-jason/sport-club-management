import type { Pose } from './pose'

/*
 * The drawing (ADR 0061): a pose becomes the shape of every part of a player, a kit whose body may
 * be missing. Units: a player is about 215 high, the feet stand on y = 0 at x = 0. Pure, so the
 * server's still picture and the rig's next frame always agree.
 */

export type Point = readonly [x: number, y: number]

const RAD = Math.PI / 180
const [THIGH, SHIN, UPPER_ARM, FOREARM] = [47, 46, 32, 30]

const along = (a: Point, b: Point, k: number): Point => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
]
const reach = (from: Point, angle: number, length: number): Point => [
  from[0] + Math.sin(angle * RAD) * length,
  from[1] + Math.cos(angle * RAD) * length,
]
const n1 = (v: number) => String(Math.round(v * 10) / 10)
export const path = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}Z`

type Quad = [Point, Point, Point, Point]
/** A limb: from `w0` wide at `a` to `w1` at `b`, each end drawn on by `e0` and `e1`. */
function taper(a: Point, b: Point, w0: number, w1: number, e0 = 0, e1 = 0): Quad {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const [ux, uy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  const [ax, ay] = [a[0] - ux * e0, a[1] - uy * e0]
  const [bx, by] = [b[0] + ux * e1, b[1] + uy * e1]
  return [
    [ax - (uy * w0) / 2, ay + (ux * w0) / 2],
    [bx - (uy * w1) / 2, by + (ux * w1) / 2],
    [bx + (uy * w1) / 2, by - (ux * w1) / 2],
    [ax + (uy * w0) / 2, ay - (ux * w0) / 2],
  ]
}

export type Frame = {
  /** Outlines, by part. */
  d: Record<string, string>
  /** Transforms, by part. */
  at: Record<string, string>
  /** On the ground's own scale: the tip of the near boot, the near hand and where it points. */
  toe: Point
  hand: Point
  grip: number
}

/** `t` only moves the cloth and the hair. */
export function frameOf(given: Pose, t = 0): Frame {
  const { sin, cos, abs, max } = Math
  // Everything leans into it a little more than the angles say.
  const q = {
    ...given,
    lean: given.lean * 1.38 + 2.5,
    tn: given.tn * 1.1,
    tf: given.tf * 1.1,
    hd: given.hd - 3,
  }
  const up = q.lean * RAD
  /** A point of the torso: x across, y up from the hips; broad at the shoulders. */
  const torso = (x0: number, y0: number): Point => {
    const y = y0 > 50 ? y0 + 3 : y0
    const x = abs(x0) > 9 ? x0 * (y0 > 30 ? 1.24 : y0 > 10 ? 1.02 : 0.98) : x0
    return [x * cos(up) + y * sin(up), x * sin(up) - y * cos(up)]
  }
  const d: Record<string, string> = {}
  const at: Record<string, string> = {}

  const legOf = (x: number, thigh: number, knee: number, foot: number) => {
    const hip = torso(x, 2)
    const k = reach(hip, thigh, THIGH)
    return { hip, k, a: reach(k, thigh - knee, SHIN), foot: foot * RAD }
  }
  const near = legOf(-3, q.tn, q.kn, q.an)
  const far = legOf(5, q.tf, q.kf, q.af)
  const sole = (l: typeof near) => l.a[1] + cos(l.foot) * 8 + sin(l.foot) * 14
  const low = max(sole(near), sole(far))
  const lift = -low - q.h

  const leg = (side: 'n' | 'f', l: typeof near) => {
    const { hip, k, a } = l
    const hem = along(hip, k, 0.66)
    const top = along(k, a, 0.2)
    const calf = along(k, a, 0.45)
    d[`${side}Shorts`] = path(taper(hip, hem, 34, 34, 7))
    d[`${side}Stripe`] = path(taper(along(hip, k, 0.52), hem, 34.1, 35))
    const lower = taper(calf, a, 22, 12.5)
    const [t0, t1] = taper(top, calf, 19, 22)
    d[`${side}Sock`] = path([
      t0,
      t1,
      lower[1],
      lower[2],
      taper(calf, a, 22, 11.5)[3],
      taper(top, calf, 19, 17)[3],
    ])
    d[`${side}Band`] = path(taper(along(top, a, 0.08), along(top, a, 0.24), 21.5, 22))
    d[`${side}Leg`] =
      path(taper(along(hip, k, 0.5), k, 26, 19, 0, 3)) + path(taper(k, along(k, a, 0.3), 19, 19, 3))
    const [c, s] = [cos(l.foot), sin(l.foot)]
    const shoe = (points: readonly Point[]) =>
      path(points.map(([x, y]) => [a[0] + x * c - y * s, a[1] + x * s + y * c]))
    d[`${side}Boot`] = shoe([
      [-6, -7],
      [5, -7],
      [10, -1],
      [20, 2],
      [23, 6.5],
      [-7, 6.5],
      [-8, 0],
    ])
    d[`${side}Sole`] = shoe([
      [-9, 7],
      [24.5, 7],
      [23, 10.5],
      [17, 10.5],
      [16, 9],
      [-2, 9],
      [-3, 10.5],
      [-8, 10.5],
    ])
  }
  leg('f', far)
  leg('n', near)

  const arm = (side: 'n' | 'f', from: Point, shoulder: number, bend: number) => {
    const angle = shoulder + q.lean * 0.4
    const elbow = reach(from, angle, UPPER_ARM)
    const hand = reach(elbow, angle + bend, FOREARM)
    const cuff = along(from, elbow, 0.86)
    d[`${side}Sleeve`] = path(taper(from, cuff, 29, 25.5, 7))
    d[`${side}Cuff`] = path(taper(along(from, elbow, 0.75), cuff, 27, 26.2))
    d[`${side}Arm`] =
      path(taper(along(from, elbow, 0.6), elbow, 17, 14, 0, 2)) +
      path(taper(elbow, hand, 15.5, 9.5, 3))
    d[`${side}Wrist`] = path(taper(along(elbow, hand, 0.62), along(elbow, hand, 0.9), 14.5, 13))
    at[`${side}Hand`] = `translate(${n1(hand[0])} ${n1(hand[1])})`
    if (side === 'n') {
      const s = taper(from, cuff, 29, 25.5, 5)
      d.nFold = path([s[3], s[2], along(s[2], s[1], 0.3), along(s[3], s[0], 0.38)])
    }
    return { hand, grip: angle + bend }
  }
  arm('f', torso(12, 60), q.sf, q.ef)
  const { hand, grip } = arm('n', torso(-13, 57), q.sn, q.en)

  const flap = sin(t * 17) * 2.6 * Math.min(1, abs(q.lean) / 14) + sin(t * 2.2) * 0.8
  const tail = torso(-23 - flap, -13 + abs(flap) * 0.6)
  d.shirt = path([
    torso(-9, 69),
    torso(-20, 64),
    torso(-25, 54),
    torso(-23, 36),
    torso(-19, 14),
    tail,
    torso(0, -15),
    torso(20, -10),
    torso(19, 12),
    torso(24, 36),
    torso(24, 54),
    torso(17, 65),
    torso(9, 69),
    torso(1, 63),
  ])
  d.shade =
    path([
      torso(-20, 64),
      torso(-25, 54),
      torso(-23, 36),
      torso(-19, 14),
      tail,
      torso(-10, -14),
      torso(-9, 14),
      torso(-15, 40),
      torso(-12, 62),
    ]) + path([torso(20, -10), torso(19, 10), torso(4, 2), torso(12, -3), torso(-2, -11)])
  d.light = path([torso(24, 54), torso(24, 37), torso(18, 44), torso(16, 62)])
  d.inside = path([torso(-9, 69), torso(-4, 73), torso(5, 73), torso(9, 69), torso(1, 61)])
  d.collar = path([torso(-10, 69), torso(1, 61.5), torso(10, 69)]).slice(0, -1)
  d.neck = path(taper(torso(1, 63), torso(3, 80), 19, 16))

  const [hx, hy] = torso(5 + q.hd * 0.12, 88)
  at.head = `translate(${n1(hx)} ${n1(hy)}) rotate(${n1(q.lean * 0.5 + q.hd)})`
  at.tail = `rotate(${n1(sin(t * 9) * 7)} -10 -14)`
  const [cx, cy] = torso(5, 24)
  at.chest = `translate(${n1(cx)} ${n1(cy)}) rotate(${n1(q.lean)}) skewX(-8)`
  at.prop = `translate(${n1(hand[0])} ${n1(hand[1])}) rotate(${n1(-grip)})`
  at.body = `translate(0 ${n1(lift)})`
  at.shadow = `translate(${n1((near.a[0] + far.a[0]) / 2)} 1) scale(${n1(44 - q.h * 0.35)} ${n1(5.5 - q.h * 0.05)})`

  const ground = ([x, y]: Point): Point => [x, y + lift]
  return {
    d,
    at,
    toe: ground([near.a[0] + cos(near.foot) * 20, near.a[1] + sin(near.foot) * 20]),
    hand: ground(hand),
    grip,
  }
}

/** The blade of colour behind a boot or a racket: thin at its oldest point, `width` at the tip. */
export function trailPath(trail: readonly Point[], width: number): string {
  if (trail.length < 3) return ''
  const [left, right]: [Point[], Point[]] = [[], []]
  trail.forEach((p, i) => {
    const [a, b] = [trail[Math.max(0, i - 1)]!, trail[Math.min(trail.length - 1, i + 1)]!]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const h = (width * i) / (trail.length - 1) / 2
    const [x, y] = [(-(b[1] - a[1]) / l) * h, ((b[0] - a[0]) / l) * h]
    left.push([p[0] + x, p[1] + y])
    right.unshift([p[0] - x, p[1] - y])
  })
  return path([...left, ...right])
}
