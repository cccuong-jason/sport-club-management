import type { Pose } from './pose'

/*
 * The art pack's figure: a person and a pose become a list of flat shapes. It is the drawing of the
 * invisible player (ADR 0061) with a body of its own: build, hair, kit cut, a blade or a chair.
 * Units: an adult is about 215 high, the feet stand on y = 0 at x = 0. Pure, so the server's still
 * and the next frame agree. The number and the order of the shapes depend on the person, never on
 * the pose: that is what lets the rig move them by index.
 */

export type Point = readonly [x: number, y: number]

/** One shape: its class (styles/art.css), its outline or a drawing of its own, where it stands. */
export type Part = {
  c?: string
  d?: string
  /** Ready markup instead of an outline; it never changes. */
  g?: string
  t?: string
  o?: number
}

export type Kit = 'tomato' | 'cream' | 'sun' | 'lime' | 'sky' | 'pitch' | 'plum' | 'ink'
export type Cut = 'plain' | 'sash' | 'hoops' | 'half' | 'band'
export type Hair =
  | 'short'
  | 'quiff'
  | 'tail'
  | 'bun'
  | 'bob'
  | 'curls'
  | 'crop'
  | 'receding'
  | 'hijab'
  | 'cap'
  | 'helmet'

export type Person = {
  id: string
  /** Height, and how broad and heavy. */
  tall: number
  wide: number
  limb: number
  belly: number
  head: number
  skin: 0 | 1 | 2 | 3
  hair: Hair
  /** The hair's colour; `ink` without it. */
  tone?: 'grey' | 'brown'
  glasses?: boolean
  headband?: boolean
  moustache?: boolean
  kit: Kit
  cut: Cut
  number?: number
  top: 'jersey' | 'vest' | 'long' | 'jacket' | 'under'
  bottom: 'shorts' | 'skirt' | 'trousers' | 'tights'
  /** The colour of the bottom: dark ink, plum, navy or the light one. */
  below?: 'plum' | 'navy' | 'cream'
  socks: 'high' | 'low'
  shoes: 'boots' | 'trainers'
  shoe?: 'sun' | 'cream' | 'tomato' | 'lime' | 'ink'
  gloves?: boolean
  whistle?: boolean
  /** The near leg ends in a running blade. */
  blade?: boolean
  chair?: boolean
}

/** An open hand along the forearm: a thumb and four fingers. */
const SPREAD: readonly (readonly [number, number])[] = [
  [-5, -3],
  [5, -3],
  [8, 1],
  [14, 7],
  [11, 10],
  [6.5, 7],
  [8, 18],
  [5, 19],
  [3, 10],
  [2.4, 22],
  [-1, 22],
  [-1.4, 10.4],
  [-4.4, 20],
  [-7.4, 19],
  [-5.4, 9],
  [-9.6, 15],
  [-12, 12.6],
  [-7, 3],
]

const RAD = Math.PI / 180
const [THIGH, SHIN, UPPER, FORE] = [47, 46, 32, 31]
const { sin, cos, abs, max, min, atan2, acos, hypot, PI } = Math

const along = (a: Point, b: Point, k: number): Point => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
]
const reach = (from: Point, angle: number, length: number): Point => [
  from[0] + sin(angle * RAD) * length,
  from[1] + cos(angle * RAD) * length,
]
const n1 = (v: number) => String(Math.round(v * 10) / 10)
export const path = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}Z`
const line = (points: readonly Point[]) => path(points).slice(0, -1)
export const place = (x: number, y: number, turn = 0) =>
  `translate(${n1(x)} ${n1(y)})${turn ? ` rotate(${n1(turn)})` : ''}`

/** A limb: `w0` wide at `a`, `w1` at `b`, each end drawn on by `e0` and `e1`. */
function taper(a: Point, b: Point, w0: number, w1: number, e0 = 0, e1 = 0): Point[] {
  const l = hypot(b[0] - a[0], b[1] - a[1]) || 1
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

const HEAD =
  'M-12 -6C-13 -20 -4 -25 5 -23C14 -21 16 -13 14.5 -4L16.5 2L13.5 4C13 11 9 14 3 13C-5 12 -11 6 -12 -6Z'
/** The shaded side of the face: the jaw and the cheek behind it. */
const JAW = 'M-12 -6L-5 -8L-1 2L6 6L13.4 5C13 11 9 14 3 13C-5 12 -11 6 -12 -6Z'
const EAR = 'M-6 -6L-1 -7L0 0L-4 3Z'

/** Each head of hair: what lies over the head, and what hangs behind the neck. */
const HAIRS: Record<Hair, { over: string; lit?: string; behind?: string }> = {
  short: {
    over: 'M-14 0C-18 -20 -8 -30 6 -28C15 -27 18 -20 15 -14C8 -17 2 -16 -2 -13C-3 -9 -3 -6 -6 -5L-8 3C-11 4 -13 3 -14 0Z',
  },
  quiff: {
    over: 'M-13 -1L-15 -17L-7 -28L4 -38L24 -34L18 -26L16 -15L4 -17L-3 -12L-5 -4L-9 2Z',
    lit: 'M4 -38L24 -34L18 -26L6 -29Z',
  },
  tail: {
    over: 'M-14 0C-18 -20 -8 -30 6 -28C15 -27 18 -20 15 -14C8 -17 2 -16 -2 -13C-3 -9 -3 -6 -6 -5L-8 3C-11 4 -13 3 -14 0Z',
  },
  bun: {
    over: 'M-13 -1L-16 -14L-9 -26L5 -29L15 -24L15 -14L3 -17L-3 -11L-6 -4L-9 3ZM-8 -24L-20 -29L-25 -38L-17 -46L-6 -43L-1 -33Z',
    lit: 'M-17 -46L-6 -43L-1 -33L-10 -37Z',
  },
  bob: {
    over: 'M15 -13L16 -22L6 -30L-9 -28L-18 -17L-21 3L-19 15L-6 17L-3 6L-4 -7L2 -17Z',
    lit: 'M6 -30L-9 -28L-18 -17L-6 -21Z',
  },
  curls: {
    over: 'M-9 6L-19 5L-20 -4L-27 -10L-22 -18L-25 -28L-14 -31L-9 -41L2 -36L13 -41L18 -31L25 -26L18 -14L5 -17L-2 -11L-4 -2Z',
    lit: 'M-9 -41L2 -36L13 -41L18 -31L4 -28L-10 -31Z',
  },
  crop: {
    over: 'M-13 -4L-14 -16L-6 -25L6 -27L14 -21L15 -14L3 -16L-4 -11L-6 -5Z',
  },
  receding: {
    over: 'M-14 2L-16 -12L-11 -22L-3 -24L-5 -16L-1 -12L-4 -4L-7 4Z',
  },
  hijab: {
    over: 'M15 -13L15 -22L5 -31L-9 -28L-18 -16L-19 2L-15 20L2 24L13 15L7 13L-2 7L-6 -4L-2 -15L6 -18Z',
    lit: 'M15 -13L15 -22L5 -31L-7 -20L-2 -15L6 -18Z',
  },
  cap: {
    over: 'M-14 1L-15 -11L13 -14L-1 -12L-6 -4L-8 3Z',
  },
  helmet: {
    over: 'M-14 1L-15 -11L13 -14L-1 -12L-6 -4L-8 3Z',
  },
}
/** Worn over the hair, in the kit's or an own colour. */
const CAP = 'M-16 -10L-15 -22L-6 -30L6 -30L14 -23L15 -17L31 -13L30 -9L14 -11Z'
const CAP_LIT = 'M-6 -30L6 -30L14 -23L15 -17L4 -19Z'
/** A motorbike half helmet: a round shell down to the ear, a rubber rim, a short peak, a chin strap. */
const HELMET = 'M-19 -5C-23 -24 -13 -37 2 -37C16 -37 23 -27 21 -12Z'
const HELMET_LIT = 'M-6 -35.5C8 -40 21 -31 21 -15C15 -25 7 -31 -6 -35.5Z'
const HELMET_BAND = 'M-20.3 -13C-14 -17 12 -21 21.3 -19L21.2 -14C12 -16 -12 -11 -19.8 -8Z'
const PEAK = 'M20 -18C27 -17 31 -14 33 -10L20 -10Z'
const RIM = 'M-19 -5L21 -11.5'
const STRAP = 'M-12 -5L-5 6L-1 -8M-5 6L3 14L10 13'

/** The shirt's outline and what is drawn on it, across and up from the hips. */
type Fig = readonly (readonly [number, number])[]
const CUTS: Record<Cut, Fig | null> = {
  plain: null,
  sash: [
    [-20, 62],
    [-4, 68],
    [20, 12],
    [20, -8],
    [12, -11],
  ],
  hoops: [
    [-23, 42],
    [23, 42],
    [22, 27],
    [-20, 27],
  ],
  half: [
    [1, 63],
    [9, 69],
    [17, 65],
    [24, 54],
    [24, 36],
    [19, 12],
    [20, -10],
    [1, -14],
  ],
  band: [
    [-24, 50],
    [24, 50],
    [24, 38],
    [-23, 38],
  ],
}

const DIGITS = [
  'M6 3H14L17 6V22L14 25H6L3 22V6Z',
  'M5 9L12 3V28',
  'M3 9L7 3H14L17 7V11L4 25H18',
  'M3 3H16L10 12H13L17 16V21L13 25H6L3 22',
  'M14 28V3L3 19H20',
  'M17 3H5L4 13H13L17 17V21L13 25H3',
  'M15 3H8L3 10V21L7 25H13L17 21V17L13 13H4',
  'M2 3H17L8 28',
  'M7 14L4 11V6L7 3H13L16 6V11L13 14H7L3 18V22L6 25H14L17 22V18L13 14',
  'M5 25H12L17 18V7L13 3H7L3 7V11L7 15H16',
]
const digitsOf = (value: number) => {
  const digits = [...String(value)]
  const width = digits.length * 23 - 3
  return digits
    .map(
      (n, i) => `<path transform="translate(${i * 23 - width / 2} -28)" d="${DIGITS[Number(n)]}"/>`,
    )
    .join('')
}

/** Where things of a drawn person are, on the ground's scale, for a ball or a trail. */
export type Joints = {
  hand: Point
  handFar: Point
  /** Where what the hand holds points, in degrees. */
  grip: number
  toe: Point
  head: Point
  /** At the lips, for a whistle or a bottle. */
  mouth: Point
  hip: Point
}

export type Held = {
  near?: string
  far?: string
  /** On the back, behind. */ back?: string
  /** Under the near arm. */ side?: string
}

export type Options = {
  held?: Held
  /** Drawn the other way round: the number is turned back. */
  flip?: boolean
  /** An open hand; `spread` has its fingers apart, for a hand seen from close by. */
  open?: boolean | 'spread'
}

export function figure(p: Person, q: Pose, t = 0, { held = {}, flip, open }: Options = {}) {
  const up = q.lean * RAD
  const w = p.wide
  const m = p.limb
  const vest = p.top === 'vest'
  const long = p.top === 'long' || p.top === 'jacket' || p.top === 'under'
  const trousers = p.bottom === 'trousers'

  /** A point of the torso: across, and up from the hips; broad at the shoulders. */
  const torso = (x0: number, y0: number): Point => {
    const y = y0 > 50 ? y0 + 3 : y0
    let x = abs(x0) > 9 ? x0 * (y0 > 30 ? 1.22 : y0 > 10 ? 1.02 : 0.98) * w : x0
    if (x0 > 9 && y0 < 40) x += p.belly * (1 - abs(y0 - 12) / 34)
    return [x * cos(up) + y * sin(up), x * sin(up) - y * cos(up)]
  }

  // ---- legs: where they are, then how far the whole body is off the ground
  const legOf = (x: number, thigh: number, knee: number, foot: number) => {
    const hip: Point = [x, -2]
    const k = reach(hip, thigh, THIGH)
    return { hip, k, a: reach(k, thigh - knee, SHIN), foot: foot * RAD }
  }
  const N = legOf(-4 * w, q.tn, q.kn, q.an)
  const F = legOf(5 * w, q.tf, q.kf, q.af)
  const sole = (l: typeof N) =>
    max(l.a[1] + cos(l.foot) * 9 + max(sin(l.foot) * 22, -sin(l.foot) * 9), l.k[1] + 10 * m)
  const low = max(sole(N), sole(F), 17)
  const lift = -low - q.h
  const ground = ([x, y]: Point): Point => [x, y + lift]

  const parts: Part[] = []
  const add = (c: string, d: string) => void parts.push({ c, d })

  // ---- arms
  const armOf = (
    from: Point,
    shoulder: number,
    bend: number,
    g: number,
    tx: number,
    ty: number,
  ) => {
    let s = shoulder
    let e = bend
    if (g > 0) {
      const [dx, dy] = [tx - from[0], ty - lift - from[1]]
      const l = clampTo(hypot(dx, dy), 8, UPPER + FORE - 0.2)
      const inner = acos((UPPER ** 2 + FORE ** 2 - l * l) / (2 * UPPER * FORE))
      const off = acos((UPPER ** 2 + l * l - FORE ** 2) / (2 * UPPER * l))
      const s1 = (atan2(dx, dy) - off) / RAD
      const turn = ((((s1 - s) % 360) + 540) % 360) - 180
      s += turn * g
      e += ((PI - inner) / RAD - e) * g
    }
    const elbow = reach(from, s, UPPER)
    return { from, elbow, hand: reach(elbow, s + e, FORE), grip: s + e }
  }
  const A = armOf(torso(-12, 57), q.sn, q.en, q.gn, q.nx, q.ny)
  const B = armOf(torso(12, 60), q.sf, q.ef, q.gf, q.fx, q.fy)

  /** What a sent hand holds keeps its own angle (`wrist`); else it follows the forearm. */
  const hold = (markup: string | undefined, a: typeof A, wrist: number, g: number) => {
    if (markup) parts.push({ g: markup, t: place(a.hand[0], a.hand[1], -a.grip * (1 - g) + wrist) })
  }
  const fist = (a: typeof A): string => {
    const c = cos(-a.grip * RAD)
    const s = sin(-a.grip * RAD)
    const shape: Fig = p.gloves
      ? [
          [-8, -4],
          [8, -4],
          [12, 4],
          [10, 12],
          [7, 20],
          [-6, 21],
          [-10, 14],
        ]
      : open === 'spread'
        ? SPREAD
        : open
          ? [
              [-5, -3],
              [5, -3],
              [10, 3],
              [6, 6],
              [5, 14],
              [-5, 15],
              [-6, 5],
            ]
          : [
              [-5.5, -3],
              [5, -3],
              [8, 2],
              [6, 9],
              [-4, 10],
              [-7, 5],
            ]
    return path(shape.map(([x, y]) => [a.hand[0] + x * c - y * s, a.hand[1] + x * s + y * c]))
  }
  const arm = (side: 'n' | 'f', a: typeof A) => {
    const { from, elbow, hand } = a
    const cuff = along(from, elbow, 0.86)
    if (long) {
      const cloth = p.top === 'under' ? 'a-under' : 'a-kit'
      add(`${cloth} ${side}`, path(taper(elbow, along(elbow, hand, 0.86), 18 * m, 13 * m, 3)))
      add(`${cloth} ${side}`, path(taper(from, elbow, 27 * m, 19 * m, 7, 3)))
      if (!p.gloves) add(`a-skin ${side}`, fist(a))
      else add(`a-glove ${side}`, fist(a))
      if (p.top === 'under') add(`a-kit ${side}`, path(taper(from, cuff, 29 * m, 25.5 * m, 7)))
      else
        add(
          `a-trim ${side}`,
          path(taper(along(elbow, hand, 0.76), along(elbow, hand, 0.9), 14.5 * m, 13.6 * m)),
        )
      return
    }
    add(
      `a-skin ${side}`,
      path(
        taper(
          along(from, elbow, vest ? 0 : 0.6),
          elbow,
          (vest ? 21 : 17) * m,
          14 * m,
          vest ? 8 : 0,
          2,
        ),
      ) + path(taper(elbow, hand, 15.5 * m, 9.5 * m, 3)),
    )
    add(p.gloves ? `a-glove ${side}` : `a-skin ${side}`, fist(a))
    if (!vest) {
      add(`a-kit ${side}`, path(taper(from, cuff, 29 * m, 25.5 * m, 7)))
      add(`a-trim ${side}`, path(taper(along(from, elbow, 0.74), cuff, 27.4 * m, 26.6 * m)))
    }
  }

  // ---- legs
  const leg = (side: 'n' | 'f', l: typeof N) => {
    const { hip, k, a } = l
    const [c, s] = [cos(l.foot), sin(l.foot)]
    const shoe = (points: Fig) =>
      path(points.map(([x, y]) => [a[0] + x * c - y * s, a[1] + x * s + y * c]))
    const bladed = p.blade && side === 'n'
    const hem = along(hip, k, 0.68)
    const skin = p.bottom === 'tights' ? 'a-under' : 'a-skin'
    if (trousers) {
      add(`a-below ${side}`, path(taper(k, along(k, a, 0.94), 21 * m, 16 * m, 4)))
      add(`a-below ${side}`, path(taper(hip, k, 33 * m, 21 * m, 7, 4)))
    } else {
      add(
        `${skin} ${side}`,
        path(taper(along(hip, k, 0.4), k, 28 * m, 19 * m, 0, 3)) +
          (bladed
            ? ''
            : path(taper(k, along(k, a, 0.42), 19 * m, 21 * m, 3)) +
              path(taper(along(k, a, 0.38), a, 21 * m, 12 * m))),
      )
    }
    if (bladed) {
      // A socket below the knee, then the spring: back, down and forward to the toe.
      const u = (k1: number, x: number): Point => {
        const at = along(k, a, k1)
        const h = (q.tn - q.kn) * RAD
        return [at[0] + x * cos(h), at[1] - x * sin(h)]
      }
      parts.push({
        c: 'a-blade',
        d: line([
          u(0.3, 1),
          u(0.5, -3),
          u(0.72, -13),
          u(0.92, -11),
          ...(
            [
              [-3, 6],
              [8, 8.5],
              [19, 7],
            ] as const
          ).map(([x, y]): Point => [a[0] + x * c - y * s, a[1] + x * s + y * c]),
        ]),
      })
      add('a-socket', path(taper(along(k, a, 0.04), along(k, a, 0.46), 22 * m, 14 * m, 4)))
    } else {
      if (p.socks === 'high' && !trousers) {
        const calf = along(k, a, 0.44)
        const top = taper(along(k, a, 0.2), calf, 20.5 * m, 22.5 * m)
        const low1 = taper(calf, a, 22.5 * m, 13 * m)
        add(`a-sock ${side}`, path([top[0]!, top[1]!, low1[1]!, low1[2]!, low1[3]!, top[3]!]))
        add(`a-trim ${side}`, path(taper(along(k, a, 0.26), along(k, a, 0.38), 21.8 * m, 22.6 * m)))
      } else if (!trousers)
        add(`a-sock low ${side}`, path(taper(along(k, a, 0.78), a, 14.5 * m, 13 * m)))
      add(
        `a-shoe ${side}`,
        shoe(
          p.shoes === 'boots'
            ? [
                [-6, -7],
                [5, -7],
                [10, -1],
                [20, 2],
                [23, 6.5],
                [-7, 6.5],
                [-8, 0],
              ]
            : [
                [-8, -8],
                [5, -9],
                [10, -3],
                [20, 0],
                [24, 5],
                [23, 7],
                [-9, 7],
                [-9, -2],
              ],
        ),
      )
      add(
        'a-sole',
        shoe(
          p.shoes === 'boots'
            ? [
                [-9, 7],
                [24.5, 7],
                [23, 10.5],
                [17, 10.5],
                [16, 9],
                [-2, 9],
                [-3, 10.5],
                [-8, 10.5],
              ]
            : [
                [-10, 6.5],
                [24.5, 6],
                [25, 10.5],
                [-9, 10.5],
              ],
        ),
      )
    }
    if (!trousers && p.bottom !== 'skirt') {
      add(`a-below ${side}`, path(taper(hip, hem, 34 * m, 35 * m, 7)))
      add(`a-kit flat ${side}`, path(taper(along(hip, k, 0.55), hem, 35 * m, 36 * m)))
    }
  }

  // ---- the chair stands under everything; its near wheel comes last
  const wheel = (x: number, y: number, r: number) => {
    const spokes = [0, 1, 2, 3, 4, 5]
      .map((i) => {
        const g = q.spin * RAD + (i * PI) / 6
        return `M${n1(x - cos(g) * r)} ${n1(y - sin(g) * r)}L${n1(x + cos(g) * r)} ${n1(y + sin(g) * r)}`
      })
      .join('')
    const ring = (rr: number) =>
      `M${n1(x - rr)} ${n1(y)}a${rr} ${rr} 0 1 1 ${2 * rr} 0a${rr} ${rr} 0 1 1 ${-2 * rr} 0Z`
    return { spokes, tyre: ring(r), rim: ring(r - 5) }
  }
  const axle: Point = [-6, -lift - 38]
  if (p.chair) {
    const back = wheel(axle[0] + 9, axle[1] + 1, 36)
    add('a-tyre f', back.tyre)
    add('a-frame', `M-24 -34L-20 8L30 8L44 ${n1(-lift - 13)}H62M26 8L20 ${n1(-lift - 12)}`)
  }

  arm('f', B)
  if (held.far) hold(held.far, B, q.wf, q.gf)
  leg('f', F)
  if (held.back) parts.push({ g: held.back, t: place(...torso(-14, 40), q.lean) })

  const [hx, hy] = torso(5 + q.hd * 0.12, 88)
  const turn = q.lean * 0.62 + q.hd
  const headAt = `${place(hx, hy, turn)}${p.head === 1 ? '' : ` scale(${p.head})`}`
  const inHead = (c: string, d: string) => void parts.push({ c, d, t: headAt })
  if (p.hair === 'tail')
    parts.push({
      c: p.tone ? `a-hair ${p.tone}` : 'a-hair',
      d: 'M-10 -19C-22 -26 -34 -16 -36 2C-28 -6 -22 -6 -12 -8Z',
      t: `${headAt} rotate(${n1(sin(t * 9) * 7)} -10 -14)`,
    })
  add('a-skin f', path(taper(torso(1, 62), torso(3, 80), 19 * m, 16 * m)))

  leg('n', N)
  // The hips close the gap between a raised thigh and the shirt.
  const hips = p.bottom === 'skirt' ? null : 'a-below n'
  if (hips)
    add(hips, path([torso(-17, 8), torso(-15, -10), torso(0, -15), torso(14, -8), torso(15, 8)]))
  else {
    // A pleated skirt goes with both thighs.
    const [a, b] = q.tn < q.tf ? [N, F] : [F, N]
    const hemA = along(a.hip, a.k, 0.66)
    const hemB = along(b.hip, b.k, 0.66)
    const out = (h: Point, l: typeof N, side: number): Point => {
      const g = atan2(l.k[0] - l.hip[0], l.k[1] - l.hip[1])
      return [h[0] + cos(g) * 25 * side * w, h[1] - sin(g) * 25 * side * w]
    }
    const [p0, p3] = [out(hemA, a, -1), out(hemB, b, 1)]
    const [p1, p2] = [along(p0, p3, 0.36), along(p0, p3, 0.68)]
    const sag = (at: Point): Point => [at[0], at[1] + 5]
    const [h0, h1, h2, h3] = [torso(-17, 12), torso(-6, 12), torso(7, 12), torso(17, 12)]
    add('a-below n', path([h0, p0, sag(p1), sag(p2), p3, h3]))
    add(
      'a-below f',
      path([h1, sag(p1), sag(along(p1, p2, 0.45)), torso(-1, 12)]) +
        path([h2, sag(p2), along(p2, p3, 0.45), torso(12, 12)]),
    )
  }

  // ---- the shirt
  const flap = sin(t * 17) * 2.4 * min(1, abs(q.lean) / 14) + sin(t * 2.2) * 0.8
  const tail = torso(-23 - flap, -13 + abs(flap) * 0.6)
  const fold: Point[] = [
    torso(-20, 64),
    torso(-25, 54),
    torso(-23, 36),
    torso(-19, 14),
    tail,
    torso(-10, -14),
    torso(-9, 14),
    torso(-15, 40),
    torso(-12, 62),
  ]
  if (vest) {
    add(
      'a-kit n',
      path([
        torso(-8, 69),
        torso(-15, 66),
        torso(-13, 56),
        torso(-19, 45),
        torso(-19, 14),
        tail,
        torso(0, -15),
        torso(20, -10),
        torso(19, 12),
        torso(19, 42),
        torso(12, 55),
        torso(14, 66),
        torso(8, 69),
        torso(1, 58),
      ]),
    )
  } else {
    add(
      'a-kit n',
      path([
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
        torso(1, 62),
      ]),
    )
  }
  const cut = CUTS[p.cut]
  if (cut)
    add(
      'a-trim n',
      path(cut.map(([x, y]) => torso(vest ? clampTo(x, -19, y > 45 ? 12 : 19) : x, y))) +
        (p.cut === 'hoops'
          ? path([torso(-19, 13), torso(19, 13), torso(20, -1), torso(-20, -1)])
          : ''),
    )
  const tucked = vest
    ? [torso(-19, 45), torso(-19, 14), tail, torso(-10, -14), torso(-9, 14), torso(-13, 44)]
    : fold
  add(
    'a-fold',
    path(tucked) +
      path([torso(20, -10), torso(19, 10), torso(4, 2), torso(12, -3), torso(-2, -11)]),
  )
  add(
    'a-lit',
    vest
      ? path([torso(19, 40), torso(19, 24), torso(13, 34)])
      : path([torso(24, 54), torso(24, 37), torso(18, 44), torso(16, 62)]),
  )
  if (p.top === 'jacket') add('a-zip', line([torso(2, 62), torso(7, 30), torso(5, -13)]))
  if (p.number !== undefined && p.cut !== 'half') {
    const [cx, cy] = torso(4 + p.belly * 0.3, p.cut === 'plain' || p.cut === 'sash' ? 24 : 18)
    parts.push({
      g: `<g class="a-number${p.cut === 'plain' ? '' : ' on'}">${digitsOf(p.number)}</g>`,
      t: `${place(cx, cy, q.lean)}${flip ? ' scale(-1 1)' : ''} skewX(-8) scale(.94)`,
    })
  }
  parts.push({
    c: 'a-collar',
    d: line(
      vest
        ? [torso(-9, 69), torso(1, 57.5), torso(9, 69)]
        : [torso(-10, 69), torso(1, 61.5), torso(10, 69)],
    ),
  })

  // ---- the head
  const tone = p.hair === 'hijab' ? 'a-wrap' : p.tone ? `a-hair ${p.tone}` : 'a-hair'
  inHead('a-face', HEAD)
  inHead('a-jaw', JAW)
  if (p.hair !== 'hijab' && p.hair !== 'bob' && p.hair !== 'helmet') inHead('a-ear', EAR)
  if (p.moustache) inHead(tone, 'M5 3L14 1L17 5L11 7L6 7Z')
  const hair = HAIRS[p.hair]
  inHead(tone, hair.over)
  if (hair.lit) inHead('a-lit hair', hair.lit)
  if (p.hair === 'hijab')
    add(
      'a-wrap',
      path([
        torso(-13, 70),
        torso(-17, 60),
        torso(-4, 52),
        torso(12, 58),
        torso(13, 70),
        torso(6, 77),
        torso(-7, 77),
      ]),
    )
  if (p.hair === 'cap') {
    inHead('a-cap', CAP)
    inHead('a-lit hair', CAP_LIT)
  }
  if (p.hair === 'helmet') {
    inHead('a-strap', STRAP)
    inHead('a-peak', PEAK)
    inHead('a-lid', HELMET)
    inHead('a-lidband', HELMET_BAND)
    inHead('a-lit hair', HELMET_LIT)
    inHead('a-strap', RIM)
  }
  if (p.headband) inHead('a-band', 'M-16 -11L15 -20L15.5 -13L-15 -4Z')
  if (p.glasses) {
    inHead('a-lens', 'M4 -9H15L14 -1H6Z')
    inHead('a-rim', 'M-7 -8L4 -9H15L14 -1H6L4 -9')
  }
  if (p.whistle) add('a-cord', line([torso(-7, 68), torso(3, 44), torso(9, 68)]))
  if (p.whistle) add('a-metal', path([torso(0, 45), torso(9, 43), torso(8, 36), torso(1, 37)]))

  if (held.side) parts.push({ g: held.side, t: place(...torso(-10, 22), q.lean) })
  if (held.near) hold(held.near, A, q.wn, q.gn)
  arm('n', A)
  if (!vest) {
    const s = taper(
      A.from,
      along(A.from, A.elbow, long ? 1 : 0.86),
      29 * m,
      (long ? 19 : 25.5) * m,
      5,
    )
    add('a-fold', path([s[3]!, s[2]!, along(s[2]!, s[1]!, 0.3), along(s[3]!, s[0]!, 0.38)]))
  }
  if (p.chair) {
    const front = wheel(axle[0], axle[1], 38)
    add('a-spokes', front.spokes)
    add('a-tyre n', front.tyre)
    add('a-push', front.rim)
    const small = wheel(34, -lift - 8, 8)
    add('a-tyre n', small.tyre)
  }

  const joints: Joints = {
    hand: ground(A.hand),
    handFar: ground(B.hand),
    grip: A.grip - q.wn,
    toe: ground([N.a[0] + cos(N.foot) * 20, N.a[1] + sin(N.foot) * 20]),
    head: ground([hx, hy]),
    mouth: ground([
      hx + (15 * cos(turn * RAD) - 5 * sin(turn * RAD)) * p.head,
      hy + (15 * sin(turn * RAD) + 5 * cos(turn * RAD)) * p.head,
    ]),
    hip: ground([0, 0]),
  }
  return { parts, joints, lift }
}

function clampTo(v: number, lo: number, hi: number) {
  return max(lo, min(hi, v))
}

/** Where a person's shadow lies: under both feet, smaller in the air. */
export function shadowOf(q: Pose, chair = false): string {
  const foot = (t: number, k: number) => reach(reach([0, 0], t, THIGH), t - k, SHIN)[0]
  const x = chair ? 6 : (foot(q.tn, q.kn) + foot(q.tf, q.kf)) / 2
  const spread = chair ? 52 : 34 + abs(foot(q.tn, q.kn) - foot(q.tf, q.kf)) * 0.22
  return `translate(${n1(x + 3)} 1) scale(${n1(max(18, spread - q.h * 0.3))} ${n1(max(2.5, 5.5 - q.h * 0.04))})`
}
