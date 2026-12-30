import type { Layer } from '@/components/art/draw'
import type { Box, View } from '@/components/art/rally/flight'
import type { Play, Point } from '@/components/art/rally/play'

/*
 * What styles/rally.css and hero.css do with a play, and where its people are on the screen: for the
 * tests, which look at every moment at every size (e2e/rally.spec.ts looks at the page itself).
 */

const [REM, LOGO] = [16, [172, 45] as const]
const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** The slanted edge at the bottom of a strip: this much higher on the right. */
export const cutOf = (w: number) => Math.min(0.044 * w, 1.5 * REM)
/** The strip on a screen. */
export const stripOf = (w: number, screen: number): Box => ({
  w,
  h: clamp(
    (w < 640 && screen <= 700 ? 9.75 : 10) * REM,
    screen - 36.5 * REM,
    (w >= 640 ? 21 : 17.5) * REM,
  ),
  // The logo grows with the screen, as the page has it.
  logo: w >= 640 ? [224, 50] : LOGO,
  button: [w - 48, 48],
})

export function viewOf({ cam }: Play, { w, h }: Pick<Box, 'w' | 'h'>): View {
  if ('at' in cam) {
    const u = Math.min(w / cam.w, h / cam.h)
    return { x: cam.on[0] * w - cam.at[0] * u, y: cam.on[1] * h - cam.at[1] * u, u }
  }
  const ground = cutOf(w) + 0.5 * REM
  const long = w / h >= 4
  const sky = (cam.tall || long ? 0.375 : 3) * REM
  const u = Math.min(w / cam.w, (h - sky - ground) / cam.h)
  return { x: Math.max((long ? 0.6 : cam.on) * w, cam.from ?? 0) - cam.x * u, y: h - ground, u }
}

type Matrix = readonly [number, number, number, number, number, number]
const ONE: Matrix = [1, 0, 0, 1, 0, 0]
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]
const RAD = Math.PI / 180

function matrixOf(transform = ''): Matrix {
  let m = ONE
  for (const [, name, args] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b, c = 0] = args!
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (name === 'translate') m = times(m, [1, 0, 0, 1, a, b ?? 0])
    else if (name === 'scale') m = times(m, [a, 0, 0, b ?? a, 0, 0])
    else if (name === 'skewX') m = times(m, [1, 0, Math.tan(a * RAD), 1, 0, 0])
    else if (name === 'rotate') {
      const [cos, sin] = [Math.cos(a * RAD), Math.sin(a * RAD)]
      const turn: Matrix = [cos, sin, -sin, cos, 0, 0]
      m = times(times(times(m, [1, 0, 0, 1, b ?? 0, c]), turn), [1, 0, 0, 1, -(b ?? 0), -c])
    } else throw new Error(`a transform of its own: ${name}`)
  }
  return m
}

/** The corners of an outline; a curve counts with its handles, a round with its box. */
function pointsOf(d: string): Point[] {
  const out: Point[] = []
  let [x, y] = [0, 0]
  for (const [, letter, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const v = (rest!.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    if (letter === 'H') for (const n of v) out.push([(x = n), y])
    else if (letter === 'V') for (const n of v) out.push([x, (y = n)])
    else if (letter === 'a')
      for (let i = 0; i < v.length; i += 7) {
        const r = v[i + 1]!
        out.push([x, y - r], [x, y + r])
        x += v[i + 5]!
        y += v[i + 6]!
        out.push([x, y])
      }
    else if ('MLCQ'.includes(letter!))
      for (let i = 0; i < v.length; i += 2) out.push([(x = v[i]!), (y = v[i + 1]!)])
    else if (letter !== 'Z') throw new Error(`an outline of its own: ${letter}`)
  }
  return out
}

/** What somebody holds never changes: read once. */
const things = new Map<string, Point[]>()
function thingOf(g: string): Point[] {
  let points = things.get(g)
  if (!points)
    things.set(g, (points = [...g.matchAll(/ d="([^"]*)"/g)].flatMap((s) => pointsOf(s[1]!))))
  return points
}

export type Shape = { c: string; points: Point[] }
/** Everything of a person at a second, but for the shadow, in the play's units. */
export function shapesOf(layer: Layer, c: number): Shape[] {
  const at = matrixOf(layer.at)
  return layer.draw(c, c).parts.flatMap(({ c: name = 'held', d, g, t }) => {
    if (name === 'a-shadow') return []
    const m = times(at, matrixOf(t))
    const points = (d ? pointsOf(d) : thingOf(g!)).map(
      ([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const,
    )
    return [{ c: name, points }]
  })
}
export const people = (p: Play) => p.layers.filter((l) => l.c)
