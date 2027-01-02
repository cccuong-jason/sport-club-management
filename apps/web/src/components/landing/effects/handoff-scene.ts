import type { FinderSport } from '@/lib/finder'
import { STRIPS, type StripId } from './handoff-art'
import { clamp } from './stage'

/*
 * What "handoff" looks like at a moment (ADR 0084). Flat, seen from the side: no perspective, no shadow under anybody, no
 * gradient. Everything follows from the seconds it is given, so a moment always looks the same; the clock is in handoff.ts.
 * Lengths are metres of the scene times `m`, its pixels of a metre.
 */

/* ---- when -------------------------------------------------------------------------------------- */

const JOBS = 5
/** The first box leaves, then one each GAP, and is FLY in the air. */
export const FIRST = 1.7
const GAP = 1.05
const FLY = 0.8
/** All five are done; then a rest. */
export const DONE = FIRST + GAP * (JOBS - 1) + FLY + 0.55
/** The right side has left and the first court comes in. */
export const PLAY = DONE + 1.15
/** Seconds of one sport, and of the slanted edge that brings its court. */
export const EACH = 1.7
export const WIPE = 0.42
/** The picture for who asked for less motion: five green boxes, nothing in the air. */
export const STILL = DONE + 0.2

type Point = readonly [at: number, x: number, z: number, bow: number]
type Tone = 'sky' | 'sea' | 'sand' | 'turf'
type Colour =
  | 'ink'
  | 'paper'
  | 'sun'
  | 'sun-deep'
  | 'tomato'
  | 'tomato-deep'
  | 'pitch'
  | 'turf'
  | 'turf-shade'
  | 'blue'
  | 'violet'
  | 'teal'
  | 'teal-shade'
  | 'sea'
  | 'sea-shade'
  | 'sand'
  | 'sand-shade'
  | 'skin-a'
  | 'skin-b'
  | 'skin-c'
export const COLOURS: readonly Colour[] = [
  'ink',
  'paper',
  'sun',
  'sun-deep',
  'tomato',
  'tomato-deep',
  'pitch',
  'turf',
  'turf-shade',
  'blue',
  'violet',
  'teal',
  'teal-shade',
  'sea',
  'sea-shade',
  'sand',
  'sand-shade',
  'skin-a',
  'skin-b',
  'skin-c',
]
export type Palette = Record<Colour, string>

const WALL: Record<Tone, readonly [Colour, Colour]> = {
  sky: ['teal', 'teal-shade'],
  sea: ['sea', 'sea-shade'],
  sand: ['sand', 'sand-shade'],
  turf: ['turf', 'turf-shade'],
}

type Sport = {
  id: FinderSport
  wall: Tone
  behind: 'stand' | 'hall' | 'trees'
  floor: Colour
  /** A metre, as a share of the height; how high they jump; the ball's size; where it is hit. */
  metre: number
  jump: number
  ball: number
  hit: readonly [x: number, z: number]
}
/** In the order they are played. Futsal's ball is under the player's foot, in the strip. */
export const SPORTS: readonly Sport[] = [
  {
    id: 'football',
    wall: 'sky',
    behind: 'stand',
    floor: 'pitch',
    metre: 0.27,
    jump: 0,
    ball: 0.3,
    hit: [0.84, 1.02],
  },
  {
    id: 'badminton',
    wall: 'sea',
    behind: 'hall',
    floor: 'turf',
    metre: 0.222,
    jump: 0.12,
    ball: 0.26,
    hit: [0.47, 2.47],
  },
  {
    id: 'basketball',
    wall: 'sand',
    behind: 'stand',
    floor: 'sun-deep',
    metre: 0.232,
    jump: 0.25,
    ball: 0.28,
    hit: [0.49, 2.13],
  },
  {
    id: 'pickleball',
    wall: 'turf',
    behind: 'trees',
    floor: 'blue',
    metre: 0.27,
    jump: 0,
    ball: 0.17,
    hit: [0.62, 1.22],
  },
  {
    id: 'volleyball',
    wall: 'sky',
    behind: 'hall',
    floor: 'tomato',
    metre: 0.218,
    jump: 0.35,
    ball: 0.27,
    hit: [0.6, 2.2],
  },
  {
    id: 'tennis',
    wall: 'sand',
    behind: 'trees',
    floor: 'tomato-deep',
    metre: 0.265,
    jump: 0,
    ball: 0.16,
    hit: [0.5, 1.28],
  },
  {
    id: 'futsal',
    wall: 'sea',
    behind: 'stand',
    floor: 'blue',
    metre: 0.27,
    jump: 0,
    ball: 0,
    hit: [0, 0],
  },
  {
    id: 'table_tennis',
    wall: 'turf',
    behind: 'hall',
    floor: 'sea',
    metre: 0.27,
    jump: 0,
    ball: 0.07,
    hit: [0.53, 1.21],
  },
]

const share = (v: number) => clamp(v, 0, 1)
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const ease = (k: number) => k * k * (3 - 2 * k)
/** Comes in a little too far, and back. */
const settle = (k: number) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2

const leaves = (job: number) => FIRST + (JOBS - 1 - job) * GAP
/** The sport of a turn, when `first` was the one to begin with. */
export const sportAt = (turn: number, first = 0) => (first + turn) % SPORTS.length
/** What is true at a moment, for the page around the picture. */
export function momentOf(t: number, first = 0) {
  const done = Array.from({ length: JOBS }, (_, i) => i).filter(
    (i) => t - leaves(i) - FLY - 0.12 > 0.15,
  ).length
  if (t < PLAY) return { done, turn: -1, sport: null, light: false }
  const n = Math.floor((t - PLAY) / EACH)
  const over = (t - PLAY - n * EACH) / WIPE > 0.5
  const turn = over || n === 0 ? n : n - 1
  const sport = SPORTS[sportAt(turn, first)]!
  return { done, turn, sport, light: sport.wall === 'sea' || sport.wall === 'turf' }
}
/** The moment a sport's court comes in; its strip has to be there by then. */
export const turnStarts = (turn: number) => PLAY + turn * EACH

/* ---- drawing ----------------------------------------------------------------------------------- */

export type Words = {
  jobs: string[]
  results: string[]
  /** "{n}" stands for how many are done. */
  tally: string
  all: string
}
export type Scene = {
  c: CanvasRenderingContext2D
  W: number
  H: number
  /** Where the title ends, to the right and below: nobody and no box stands on it. */
  title: { right: number; bottom: number }
  /** And the sentence under it, which is there only as long as the boxes are. */
  lead: { right: number; bottom: number }
  /** The reader's text size, 1 when it is the usual one. */
  text: number
  calm: boolean
  /** The sport that is played first. */
  first: number
  /** How far the scroll has carried the jobs, 0 to 1: near things pass faster than far ones. 1 is at rest. */
  way: number
  font: string
  colours: Palette
  words: Words
  strips: Partial<Record<StripId, CanvasImageSource>>
  balls: Partial<Record<FinderSport, CanvasImageSource>>
}

/** The same "random" numbers every time. */
const BITS = (() => {
  let seed = 7
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  return Array.from({ length: 120 }, () => [next(), next(), next()] as const)
})()
const bit = (i: number) => BITS[((i % BITS.length) + BITS.length) % BITS.length]!

type Pen = ReturnType<typeof penOf>
function penOf({ c, font, colours, strips }: Scene) {
  const face = (size: number) => (c.font = `800 ${size}px ${font}`)
  const bar = (x: number, y: number, w: number, h: number, f: Colour) => {
    c.fillStyle = colours[f]
    c.fillRect(x, y, w, h)
  }
  const shape = (points: readonly (readonly [number, number])[], f: Colour) => {
    c.beginPath()
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
    c.closePath()
    c.fillStyle = colours[f]
    c.fill()
  }
  const dot = (x: number, y: number, r: number, f: Colour) => {
    c.fillStyle = colours[f]
    c.beginPath()
    c.arc(x, y, r, 0, 7)
    c.fill()
  }
  const say = (words: string, x: number, y: number, size: number, f: Colour) => {
    face(size)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = colours[f]
    c.fillText(words, x, y)
  }
  const width = (words: string, size: number) => {
    face(size)
    return c.measureText(words).width
  }
  /** The size at which `words` fit in `w`. */
  const fit = (words: string, w: number, size: number) =>
    Math.min(size, (size * w) / width(words, size))
  /** A label around the middle `x`, never past the edges `lo` and `hi`. */
  const label = (
    words: string,
    x: number,
    y: number,
    size: number,
    lo: number,
    hi: number,
    on: Colour,
    f: Colour,
  ) => {
    const z = fit(words, (hi - lo) / 1.35, size)
    const half = width(words, z) / 2 + z * 0.75
    const [at, h] = [clamp(x, lo + half, hi - half), z * 0.86]
    c.beginPath()
    c.roundRect(at - half, y - h, half * 2, h * 2, Math.min(14, h / 2))
    c.fillStyle = colours[on]
    c.fill()
    say(words, at, y + z * 0.05, z, f)
  }
  /** One pose of a strip with the person's ground at x, y. */
  const person = (id: StripId, pose: number, x: number, y: number, m: number) => {
    const picture = strips[id]
    if (!picture) return
    const [n, w, h, ax, ay, metre] = STRIPS[id]
    const k = m / metre
    const i = ((Math.floor(pose) % n) + n) % n
    c.drawImage(picture, i * w, 0, w, h, x - ax * k, y - ay * k, w * k, h * k)
  }
  return { c, bar, shape, dot, say, fit, width, label, person, colour: (f: Colour) => colours[f] }
}

/* ---- the courts -------------------------------------------------------------------------------- */

/** A court and where the player and the net, goal or basket stand in it. `x0` and `net` in pixels and metres. */
type Court = {
  sport: Sport
  PW: number
  H: number
  floor: number
  m: number
  x0: number
  net: number
  u: number
  small: boolean
}

function behind(pen: Pen, { sport, PW, floor, m, u, small }: Court) {
  const { c, bar, shape, dot } = pen
  const [, shade] = WALL[sport.wall]
  if (sport.behind === 'stand') {
    const r = small ? 15 : 25
    bar(0, floor - r * 6.6, PW, r * 6.6, shade)
    for (let row = 0; row < 3; row++)
      for (let i = -1; i * r * 2.5 < PW + r * 3; i++) {
        const [a, b, d] = bit(i * 7 + row * 41 + 60)
        const x = (i + (row % 2) * 0.5) * r * 2.5
        const up = a > 0.55 ? Math.abs(Math.sin(u * 9 + b * 6)) * r * 0.55 : 0
        const y = floor - r * 6.6 + r * (1.5 + row * 2) - up
        c.globalAlpha = 0.55
        c.fillStyle = pen.colour(
          d > 0.72 ? 'tomato' : d > 0.5 ? 'paper' : d > 0.3 ? 'violet' : 'ink',
        )
        c.beginPath()
        c.roundRect(x - r * 0.8, y + r * 0.35, r * 1.6, r * 2, r * 0.6)
        c.fill()
        dot(x, y, r * 0.52, b < 1 / 3 ? 'skin-a' : b < 2 / 3 ? 'skin-b' : 'skin-c')
        c.globalAlpha = 1
      }
    bar(
      0,
      floor - r * 1.5,
      PW,
      r * 1.5,
      sport.wall === 'sand' ? 'tomato-deep' : sport.floor === 'pitch' ? 'blue' : 'ink',
    )
  } else if (sport.behind === 'hall') {
    const [w, gap] = small ? [64, 26] : [150, 56]
    for (let x = -w; x < PW; x += w + gap)
      shape(
        [
          [x + w * 0.18, floor - m * 1.9],
          [x + w * 1.18, floor - m * 1.9],
          [x + w, floor - m * 0.75],
          [x, floor - m * 0.75],
        ],
        shade,
      )
    bar(0, floor - m * 0.34, PW, m * 0.34, shade)
  } else {
    for (let i = 0; (i - 1) * m * 0.62 < PW; i++) {
      const [a, b] = bit(i + 9)
      dot((i - 0.3) * m * 0.62, floor - m * (0.7 + 0.5 * b), m * (0.34 + 0.24 * a), shade)
    }
    bar(0, floor - m * 0.8, PW, m * 0.8, shade)
  }
}

/** Draws the court; what it returns is drawn in front of the ball. */
function court(pen: Pen, on: Court): (() => void) | void {
  const { c, bar, shape } = pen
  const { sport, PW, H, floor, m, x0, net, u, small } = on
  const { id } = sport
  const X = (v: number) => x0 + v * m
  const Y = (v: number) => floor - v * m
  bar(0, 0, PW, H, WALL[sport.wall][0])
  behind(pen, on)
  bar(0, floor, PW, H - floor, sport.floor)
  bar(0, floor, PW, small ? 4 : 7, 'paper')

  const post = (h: number, w = 0.055) => bar(X(net) - (w * m) / 2, Y(h), w * m, h * m, 'ink')
  /** A net seen along its side. */
  const mesh = (lo: number, hi: number) => {
    const w = m * 0.075
    bar(X(net) - w / 2, Y(hi), w, (hi - lo) * m, 'ink')
    for (let y = Y(hi) + m * 0.07; y < Y(lo); y += m * 0.075)
      bar(X(net) - w / 2, y, w, Math.max(1.5, m * 0.012), 'paper')
    bar(X(net) - w * 0.8, Y(hi), w * 1.6, m * 0.07, 'paper')
  }
  switch (id) {
    case 'football':
    case 'futsal': {
      const h = id === 'football' ? 2.3 : 1.8
      const x = X(net + (small ? 0 : -0.15))
      const deep = m * 1.15
      // The net gives where the ball lands.
      const give =
        id === 'football'
          ? share((u - 0.8) / 0.05) * Math.exp(-Math.max(0, u - 0.8) * 7) * m * 0.22
          : 0
      c.strokeStyle = pen.colour('paper')
      c.globalAlpha = 0.75
      c.lineWidth = Math.max(1, m * 0.01)
      c.beginPath()
      for (let i = 0; i <= 9; i++) {
        const k = i / 9
        c.moveTo(x, Y(h * k))
        c.quadraticCurveTo(
          x + deep * 0.6,
          Y(h * k * 0.97),
          x + deep * (1.05 - 0.5 * k) + give * Math.sin(k * Math.PI),
          Y(h * k * 0.96),
        )
        c.moveTo(x + deep * k * 0.55, Y(h))
        c.lineTo(x + deep * k * 1.05, floor)
      }
      c.stroke()
      c.globalAlpha = 1
      bar(x - m * 0.05, Y(h), m * 0.1, h * m, 'paper')
      bar(x - m * 0.05, Y(h), deep * 0.58, m * 0.07, 'paper')
      return
    }
    case 'badminton':
      post(1.55, 0.045)
      return mesh(0.79, 1.55)
    case 'pickleball':
      post(0.9)
      return mesh(0.1, 0.9)
    case 'tennis':
      post(1)
      return mesh(0.05, 1)
    case 'volleyball':
      post(2.43, 0.06)
      return mesh(1.4, 2.35)
    case 'table_tennis': {
      const [a, long] = [X(0.74), m * 2.74]
      bar(a, Y(0.8), long, m * 0.085, 'blue')
      bar(a, Y(0.8), long, m * 0.022, 'paper')
      for (const k of [0.14, 0.86]) bar(a + long * k - m * 0.03, Y(0.72), m * 0.06, m * 0.72, 'ink')
      bar(a + long / 2 - m * 0.012, Y(0.95), m * 0.024, m * 0.16, 'paper')
      return
    }
    case 'basketball': {
      const x = X(net + 0.42)
      bar(x + m * 0.3, Y(3), m * 0.13, m * 3, 'ink')
      shape(
        [
          [x + m * 0.04, Y(3.28)],
          [x + m * 0.4, Y(2.9)],
          [x + m * 0.4, Y(2.72)],
          [x + m * 0.04, Y(3.1)],
        ],
        'ink',
      )
      bar(x, Y(3.95), m * 0.07, m * 1.07, 'blue')
      return () => {
        const [a, b] = [x - m * 0.5, x - m * 0.04]
        const swish = u > 0.84 ? Math.exp(-(u - 0.84) * 12) : 0
        c.strokeStyle = pen.colour('paper')
        c.lineWidth = Math.max(2, m * 0.018)
        c.beginPath()
        for (let i = 0; i <= 4; i++) {
          const k = i / 4
          c.moveTo(mix(a, b, k), Y(3.05))
          c.lineTo(
            mix(a + m * 0.1, b - m * 0.1, k < 0.5 ? k + 0.25 : k - 0.25),
            Y(3.05) + m * (0.42 + 0.1 * swish),
          )
        }
        c.stroke()
        bar(a - m * 0.02, Y(3.08), m * 0.5, m * 0.06, 'tomato')
      }
    }
  }
}

/* ---- a sport ----------------------------------------------------------------------------------- */

/** Three poses to the hit, held a moment, and three after it. */
const poseAt = (u: number) =>
  u < 0.18
    ? 0
    : u < 0.48
      ? ((u - 0.18) / 0.3) * 3
      : u < 0.6
        ? 3
        : u < 0.86
          ? 3 + ((u - 0.6) / 0.26) * 3
          : 6

/** Where the ball goes: points with the moment it is there and how the way to it bends. */
function pathOf(
  id: FinderSport,
  hit: readonly [number, number],
  out: number,
  net: number,
  small: boolean,
): Point[] {
  const at = (when: number, bow = 0): Point => [when, hit[0], hit[1], bow]
  switch (id) {
    case 'football':
      return [
        [0.1, out, 1.5, 0],
        at(0.5, 0.75),
        at(0.6),
        [0.82, net + (small ? 0.35 : 0.55), 1.45, 0.25],
        [1, net + (small ? 0.3 : 0.5), 0.16, 0],
      ]
    case 'badminton':
      return [
        [0.1, out, 2.1, 0],
        at(0.5, 0.55),
        at(0.6),
        [0.84, net * 2.05, 0.72, 0],
        [1, net * 2.2, 0.1, 0],
      ]
    case 'basketball':
      return [at(0), at(0.6), [0.84, net + 0.17, 3.12, 0.55], [1, net + 0.15, 1.3, 0]]
    case 'pickleball':
      return [[0.1, out, 0.9, 0], at(0.5, 0.45), at(0.6), [0.95, net * 2.3, 0.5, 0.45]]
    case 'volleyball':
      return [[0.06, net - 0.3, 1.3, 0], at(0.5, 0.75), at(0.6), [0.9, net * 2.1, 0.9, 1.15]]
    case 'tennis':
      return [[0.1, out, 1, 0], at(0.5, 0.35), at(0.6), [0.92, net * 2.3, 0.5, 0.45]]
    default:
      return [
        [0.08, out, 1.1, 0],
        [0.34, 1.55, 0.85, 0.18],
        at(0.5, 0.12),
        at(0.6),
        [0.78, 2.75, 0.85, 0.16],
        [0.95, 4.2, 1.1, 0.1],
      ]
  }
}
export function along(path: readonly Point[], u: number): readonly [number, number] {
  const first = path[0]!
  if (u <= first[0]) return [first[1], first[2]]
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!]
    if (u > b[0]) continue
    const k = (u - a[0]) / (b[0] - a[0])
    return [mix(a[1], b[1], k), mix(a[2], b[2], k) + b[3] * 4 * k * (1 - k)]
  }
  const last = path[path.length - 1]!
  return [last[1], last[2]]
}

/** The cork of the shuttlecock in its picture points this way; it flies first. */
const CORK = 0.66

function play(
  pen: Pen,
  s: Scene,
  turn: number,
  u: number,
  came: number,
  PW: number,
  floor: number,
) {
  const { c, dot, shape } = pen
  const { H, title } = s
  const small = s.W < 900
  const sport = SPORTS[turn % SPORTS.length]!
  const { id } = sport
  // As in the picture, but their hands stay below the title, whatever its size.
  const reach = Math.max(2, sport.hit[1] + sport.jump + 0.2)
  const m = Math.max(
    60,
    Math.min(s.W * (small ? 0.364 : 0.19), H * sport.metre, (floor - title.bottom) / reach),
  )
  const x0 = PW * (small ? 0.29 : 0.34)
  const net = clamp((PW * 0.97 - x0) / m - 0.5, 1.2, 2.45)
  const on: Court = { sport, PW, H, floor, m, x0, net, u, small }
  c.save()
  if (came < 1) {
    const x = mix(-H * 0.2, PW + 40, ease(came))
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(x + H * 0.14, 0)
    c.lineTo(x - H * 0.02, H)
    c.lineTo(0, H)
    c.closePath()
    c.clip()
  }
  const front = court(pen, on)
  const jump = sport.jump * Math.sin(share((u - 0.1) / 0.85) * 3.14)
  const x =
    x0 -
    (1 - settle(share((u - 0.02) / 0.28))) * PW * 0.45 +
    (id === 'futsal' ? (u - 0.5) * m * 0.5 : 0)
  pen.person(id, Math.round(poseAt(u)), x, floor + m * 0.03 - jump * m, m)

  const hit = [sport.hit[0], sport.hit[1] + jump] as const
  if (sport.ball && (id !== 'basketball' || u > 0.58)) {
    const path = pathOf(id, hit, (PW - x0) / m + 0.4, net, small)
    const at = (v: number) => {
      const [px, pz] = along(path, v)
      return [x0 + px * m, floor - pz * m] as const
    }
    const size = sport.ball * m * (small ? 1.15 : 1)
    if (!s.calm)
      for (let j = 7; j > 0; j--) {
        const v = u - j * 0.014
        if (u > 0.6 && v < 0.6) continue
        c.globalAlpha = 0.34 * (1 - j / 8)
        dot(...at(v), size * 0.5 * (1 - j * 0.09), 'paper')
      }
    c.globalAlpha = 1
    const [bx, by] = at(u)
    const picture = s.balls[id]
    if (id === 'table_tennis') dot(bx, by, size / 2, 'paper')
    else if (picture) {
      const [nx, ny] = at(u + 0.01)
      c.save()
      c.translate(bx, by)
      c.rotate(id === 'badminton' ? Math.atan2(ny - by, nx - bx) - CORK : u * 7)
      c.drawImage(picture, -size / 2, -size / 2, size, size)
      c.restore()
    }
  }
  front?.()
  // Rays at the hit.
  if (sport.ball && id !== 'basketball' && u > 0.48 && u < 0.72) {
    const f = share((u - 0.48) / 0.22)
    const [X, Y] = [x0 + hit[0] * m, floor - hit[1] * m]
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * 6.283 + 0.2
      const [cos, sin] = [Math.cos(a), Math.sin(a)]
      const from = m * (0.17 + 0.26 * f)
      const to = from + m * 0.24 * (1 - f)
      const w = m * 0.028 * (1 - f)
      shape(
        [
          [X + cos * from - sin * w, Y + sin * from + cos * w],
          [X + cos * to, Y + sin * to],
          [X + cos * from + sin * w, Y + sin * from - cos * w],
        ],
        sport.wall === 'sky' ? 'paper' : 'sun',
      )
    }
  }
  c.restore()
}

/* ---- the boxes --------------------------------------------------------------------------------- */

const BOX: readonly (readonly [Colour, Colour])[] = [
  ['tomato-deep', 'paper'],
  ['blue', 'paper'],
  ['paper', 'ink'],
  ['sun', 'ink'],
  ['violet', 'paper'],
]
const CONFETTI: readonly Colour[] = ['tomato', 'paper', 'blue', 'pitch', 'violet']

/** A plain card with a darker lid. `green`: how long it has been done, below 0 not yet. */
function box(
  pen: Pen,
  words: Words,
  i: number,
  x: number,
  y: number,
  turned: number,
  s: number,
  green: number,
  squash: number,
) {
  const { c, bar, dot } = pen
  const h = s * 0.305
  const turn = share(green / 0.16)
  const [ground, ink] = BOX[i]!
  c.save()
  c.translate(x, y)
  c.rotate(turned)
  c.scale(1 + (1 - squash) * 0.5, squash)
  const card = (f: Colour, w: number) => {
    bar(-s / 2, -h, w, h, f)
    c.globalAlpha = 0.22
    bar(-s / 2, -h, w, h * 0.17, 'ink')
    c.globalAlpha = 1
  }
  card(ground, s)
  if (turn > 0) card('pitch', s * turn)
  const done = turn > 0.5
  const text = done ? words.results[i]! : words.jobs[i]!
  const mid = -h * 0.41
  pen.say(
    text,
    done ? -s * 0.085 : 0,
    mid,
    pen.fit(text, s * (done ? 0.66 : 0.84), s * 0.125),
    done ? 'paper' : ink,
  )
  if (green > 0.1) {
    const f = share((green - 0.1) / 0.22)
    const r = s * 0.078 * mix(2.3, 1, ease(f))
    const X = s * 0.37
    c.globalAlpha = f
    dot(X, mid, r, 'sun')
    const v = share((green - 0.24) / 0.2)
    if (v > 0) {
      // The check is written, not switched on.
      const [a, b] = [share(v / 0.4), share((v - 0.4) / 0.6)]
      c.strokeStyle = pen.colour('ink')
      c.lineWidth = r * 0.34
      c.lineCap = c.lineJoin = 'round'
      c.beginPath()
      c.moveTo(X - 0.45 * r, mid + 0.02 * r)
      c.lineTo(X + mix(-0.45, -0.12, a) * r, mid + mix(0.02, 0.36, a) * r)
      if (b > 0) c.lineTo(X + mix(-0.12, 0.46, b) * r, mid + mix(0.36, -0.34, b) * r)
      c.stroke()
    }
    c.globalAlpha = 1
  }
  c.restore()
}

/* ---- the whole --------------------------------------------------------------------------------- */

export function drawHandoff(s: Scene, t: number) {
  const { c, W, H, title, words, first } = s
  const pen = penOf(s)
  const small = W < 900
  const floor = H * 0.86
  const { turn } = momentOf(t)
  const line = small ? 4 : 7

  // The left side grows until the right one is gone; after that nothing of the right is drawn.
  const wide = ease(share((t - DONE - 0.3) / 0.75))
  const half = small ? 0.56 : 0.66
  const edge = W * mix(half, 1.01, wide)
  const open = wide < 1
  const PW = Math.min(W, edge)

  // Boxes and their tower stay clear of the title: below it, or beside it.
  const grow = small ? 1 : 1.14
  const px = W * (small ? mix(0.29, 0.46, wide) : mix(0.51, 0.46, wide))
  const px0 = W * (small ? 0.29 : 0.51)
  const most = Math.min(W * (small ? 0.44 : 0.19), H * 0.285)
  const over = [title, s.lead].filter((w) => px0 - most * grow * 0.56 <= w.right + 16)
  const beside = over.length === 0
  // With less motion the boxes are at the other side already, and only the person is below the title.
  const tower = s.calm ? 2.1 : 0.99 + 0.315 * grow * JOBS + 0.1
  const m = Math.max(
    60,
    // Clear of the torn upper edge, too.
    beside
      ? Math.min(most, (floor - H * 0.13) / tower)
      : Math.min(most, (floor - Math.max(...over.map((w) => w.bottom)) - 24) / tower),
  )
  const way = 1 - s.way
  /** Whoever carries the boxes, and the left side behind them. */
  const at = px + way * m * 0.32
  const side = () => {
    pen.bar(0, 0, PW, H, 'teal')
    c.save()
    c.beginPath()
    c.rect(0, 0, PW, H)
    c.clip()
    // Windows of a hall, far away; lines on the floor, near.
    const [pane, step] = [m * 0.62, m * 0.86]
    for (let x = -step * 2 + way * m * 0.14; x < W + step; x += step)
      pen.shape(
        [
          [x + pane * 0.18, floor - m * 1.9],
          [x + pane * 1.18, floor - m * 1.9],
          [x + pane, floor - m * 0.75],
          [x, floor - m * 0.75],
        ],
        'teal-shade',
      )
    pen.bar(0, floor, PW, H - floor, 'sea')
    for (let x = -m * 2 + way * m * 1.5; x < W + m; x += m * 1.7)
      pen.shape(
        [
          [x + m * 0.34, floor],
          [x + m * 0.62, floor],
          [x + m * 0.28, H],
          [x - m * 0.08, H],
        ],
        'sea-shade',
      )
    pen.bar(0, floor, PW, line, 'paper')
    c.restore()
  }
  const waving = () => {
    const free = t - DONE + 0.55
    const hop = s.calm ? 0 : Math.abs(Math.sin(free * 5)) * Math.exp(-free * 1.3) * m * 0.14
    pen.person('free', t * 7, at, floor + m * 0.03 - hop, m)
  }

  if (turn >= 0) {
    const n = Math.floor((t - PLAY) / EACH)
    const u = (t - PLAY) / EACH - n
    const came = share((u * EACH) / WIPE)
    if (came < 1) {
      if (n > 0) play(pen, s, first + n - 1, 1, 1, PW, floor)
      else {
        side()
        // They wave until the first court has passed over them.
        waving()
      }
    }
    play(pen, s, first + n, u, came, PW, floor)
    return
  }

  const S = m * grow
  const up = S * 0.315
  const bx = W * ((small ? 0.78 : 0.83) - half) + edge
  const pile = small ? 0.78 : 1

  // Words that reach over the right side keep the left one's ground: it begins below them.
  const under = [title, s.lead].filter((w) => w.right > W * half).map((w) => w.bottom)
  const brow = under.length ? Math.max(...under) + (small ? 14 : 20) : 0
  if (open) {
    pen.bar(0, 0, W, H, 'sun')
    pen.bar(0, 0, W, brow, 'teal')
    pen.bar(0, floor, W, H - floor, 'sun-deep')
  }
  side()

  const gone = (i: number) => share((t - leaves(i)) / FLY)
  const left = words.jobs.filter((_, i) => gone(i) < 0.12).length
  if (t > DONE - 0.55) waving()
  else pen.person('hug', t * (3 + left * 0.9), at, floor + m * 0.03, m)
  if (!open) return

  const sway = (i: number) => Math.sin(t * 2.3 - i * 0.33)
  const sx = (i: number) => at + sway(i) * m * 0.022 * (i + 1) * (left / 5 + 0.25)
  const sy = (i: number) => floor - m * 0.99 - up * i
  words.jobs.forEach((_, i) => {
    if (gone(i) <= 0) box(pen, words, i, sx(i), sy(i), sway(i) * 0.016 * (i + 1), S, -1, 1)
  })
  for (let n = 0; n < JOBS; n++) {
    const i = JOBS - 1 - n
    const g = gone(i)
    if (g <= 0) break
    const e = ease(g)
    const arc = Math.sin(g * 3.14)
    const x = mix(sx(i), bx, e)
    const y = mix(sy(i), floor - S * 0.318 * pile * n, e) - arc * m * 0.55
    const landed = t - leaves(i) - FLY
    const green = landed - 0.12
    const squash = landed > 0 && landed < 0.3 ? 1 - 0.2 * Math.sin((landed / 0.3) * 3.14) : 1
    box(pen, words, i, x, y, arc * 0.35, S * mix(1, pile, e), green, squash)
    if (s.calm || green <= 0.1 || green >= 0.9) continue
    const f = (green - 0.1) / 0.8
    const w = S * pile
    for (let j = 0; j < 12; j++) {
      const [far, spin] = bit(j + i * 3)
      const a = (j / 12) * 6.283 + i
      const r = w * (0.28 + 0.55 * (1 - (1 - f) ** 3) * (0.6 + far * 0.6))
      c.save()
      c.globalAlpha = 1 - f * f
      c.translate(
        x + Math.cos(a) * r * 1.25,
        y - w * 0.16 + Math.sin(a) * r * 0.8 + f * f * w * 0.25,
      )
      c.rotate(f * 7 * spin + a)
      pen.bar(-w * 0.022, -w * 0.014, w * 0.044, w * 0.028, CONFETTI[j % CONFETTI.length]!)
      c.restore()
    }
  }

  const shown = share((t - FIRST) / 0.4)
  if (shown <= 0) return
  const { done } = momentOf(t)
  const since = done ? t - leaves(JOBS - done) - FLY - 0.27 : 1
  const jump = since < 0.25 ? 1 + 0.16 * Math.sin((since / 0.25) * 3.14) : 1
  const z = clamp(W * 0.041, 15, 30) * Math.min(1.5, s.text) * jump
  const room = W * (1 - half)
  // Above its tower, on the right side's own ground.
  const top = Math.max(H * (small ? 0.25 : 0.17), brow + z * 1.5)
  c.globalAlpha = shown
  pen.label(
    done < JOBS ? words.tally.replace('{n}', String(done)) : words.all,
    bx,
    top,
    z,
    bx - room / 2 + 6,
    bx + room / 2 - 6,
    done < JOBS ? 'ink' : 'pitch',
    'paper',
  )
  c.globalAlpha = 1
}
