import type { MatchPitchType } from '@scm/contract'

/*
 * Playing surfaces seen from above, in metres at their true proportions, length along x. Sizes
 * follow each sport's rules; Vietnamese 5- and 7-a-side pitches have no single standard, so they
 * use the common 20 x 40 m and 30 x 50 m rentals. Each court is two SVG paths: `lines`, and
 * `bands`, the flat areas in a second tone (mown grass, a kitchen, the key).
 */

export const COURT_KINDS = [
  'football_11',
  'football_7',
  'football_5',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
] as const
export type CourtKind = (typeof COURT_KINDS)[number]

const PITCH_COURT: Record<MatchPitchType, CourtKind> = {
  eleven_a_side: 'football_11',
  seven_a_side: 'football_7',
  five_a_side: 'football_5',
  futsal: 'futsal',
}

/** The court a post is played on; null for a sport we have no drawing for. */
export function courtKindOf(sport: string, pitchType: MatchPitchType | null): CourtKind | null {
  if (sport === 'football') return pitchType ? PITCH_COURT[pitchType] : 'football_7'
  return (COURT_KINDS as readonly string[]).includes(sport) ? (sport as CourtKind) : null
}

export type Court = { l: number; w: number; lines: string; bands: string }

const n = (v: number) => String(Math.round(v * 100) / 100)
const line = (x1: number, y1: number, x2: number, y2: number) =>
  `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`
const rect = (x: number, y: number, w: number, h: number) =>
  `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`
const circle = (x: number, y: number, r: number) =>
  `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0`

/** Both halves of a symmetric court: `x` keeps the left one and mirrors the right. */
const mirrored = (l: number, half: (x: (v: number) => number, sweep: 0 | 1) => string[]) =>
  [...half((v) => v, 1), ...half((v) => l - v, 0)].join('')

/** Grass mown in `count` strips across the pitch: every other one. */
const mown = (l: number, w: number, count: number) =>
  Array.from({ length: Math.floor(count / 2) }, (_, i) =>
    rect(((2 * i + 1) * l) / count, 0, l / count, w),
  ).join('')

/** An area open to the goal line: penalty box, goal area, key. */
const area = (x: (v: number) => number, w: number, depth: number, width: number) =>
  `M${n(x(0))} ${n((w - width) / 2)}H${n(x(depth))}V${n((w + width) / 2)}H${n(x(0))}`

type Football = { box: number; boxW: number; goal?: [number, number]; r: number; arc?: number }

function football(l: number, w: number, strips: number, f: Football): Court {
  return {
    l,
    w,
    bands: mown(l, w, strips),
    lines:
      rect(0, 0, l, w) +
      line(l / 2, 0, l / 2, w) +
      circle(l / 2, w / 2, f.r) +
      mirrored(l, (x, sweep) => {
        const els = [area(x, w, f.box, f.boxW)]
        if (f.goal) els.push(area(x, w, ...f.goal))
        if (f.arc) {
          // The arc outside the box, centred on a penalty spot `arc` metres before its line.
          const dy = Math.sqrt(f.r ** 2 - f.arc ** 2)
          els.push(
            `M${n(x(f.box))} ${n(w / 2 - dy)}A${n(f.r)} ${n(f.r)} 0 0 ${sweep} ${n(x(f.box))} ${n(w / 2 + dy)}`,
          )
        }
        return els
      }),
  }
}

function build(kind: CourtKind): Court {
  switch (kind) {
    case 'football_11':
      return football(105, 68, 14, {
        box: 16.5,
        boxW: 40.32,
        goal: [5.5, 18.32],
        r: 9.15,
        arc: 5.5,
      })
    case 'football_7':
      return football(50, 30, 10, { box: 8, boxW: 16, goal: [3, 8], r: 5, arc: 1 })
    case 'football_5':
      return football(40, 20, 8, { box: 6, boxW: 12, r: 3 })
    case 'futsal': {
      const [l, w, post] = [40, 20, 1.5]
      return {
        l,
        w,
        bands: circle(l / 2, w / 2, 3),
        lines:
          rect(0, 0, l, w) +
          line(l / 2, 0, l / 2, w) +
          circle(l / 2, w / 2, 3) +
          // Quarter circles of 6 m from each post, joined by a straight line.
          mirrored(l, (x, sweep) => [
            `M${n(x(0))} ${n(w / 2 - post - 6)}A6 6 0 0 ${sweep} ${n(x(6))} ${n(w / 2 - post)}V${n(w / 2 + post)}A6 6 0 0 ${sweep} ${n(x(0))} ${n(w / 2 + post + 6)}`,
          ]),
      }
    }
    case 'volleyball': {
      const [l, w] = [18, 9]
      return {
        l,
        w,
        bands: rect(l / 2 - 3, 0, 6, w),
        lines:
          rect(0, 0, l, w) +
          line(l / 2, -0.4, l / 2, w + 0.4) +
          mirrored(l, (x) => [line(x(l / 2 - 3), 0, x(l / 2 - 3), w)]),
      }
    }
    case 'basketball': {
      const [l, w, hoop, r3, corner] = [28, 15, 1.575, 6.75, 0.9]
      const cx = hoop + Math.sqrt(r3 ** 2 - (w / 2 - corner) ** 2)
      return {
        l,
        w,
        // Floor boards along the court: every other one.
        bands: Array.from({ length: 10 }, (_, i) => rect(0, i * 1.5 + 0.75, l, 0.75)).join(''),
        lines:
          rect(0, 0, l, w) +
          line(l / 2, 0, l / 2, w) +
          circle(l / 2, w / 2, 1.8) +
          mirrored(l, (x, sweep) => [
            area(x, w, 5.8, 4.9),
            circle(x(5.8), w / 2, 1.8),
            circle(x(hoop), w / 2, 0.23),
            `M${n(x(0))} ${corner}H${n(x(cx))}A${r3} ${r3} 0 0 ${sweep} ${n(x(cx))} ${n(w - corner)}H${n(x(0))}`,
          ]),
      }
    }
    case 'badminton': {
      const [l, w, net] = [13.4, 6.1, 6.7]
      return {
        l,
        w,
        bands: rect(net - 1.98, 0, 3.96, w),
        lines:
          rect(0, 0, l, w) +
          line(0, 0.46, l, 0.46) +
          line(0, w - 0.46, l, w - 0.46) +
          line(net, -0.3, net, w + 0.3) +
          mirrored(l, (x) => [
            line(x(net - 1.98), 0, x(net - 1.98), w),
            line(x(0.76), 0, x(0.76), w),
            line(x(0), w / 2, x(net - 1.98), w / 2),
          ]),
      }
    }
    case 'pickleball': {
      const [l, w, net] = [13.41, 6.1, 6.705]
      return {
        l,
        w,
        bands: rect(net - 2.13, 0, 4.26, w),
        lines:
          rect(0, 0, l, w) +
          line(net, -0.3, net, w + 0.3) +
          mirrored(l, (x) => [
            line(x(net - 2.13), 0, x(net - 2.13), w),
            line(x(0), w / 2, x(net - 2.13), w / 2),
          ]),
      }
    }
    case 'tennis': {
      const [l, w, net, alley] = [23.77, 10.97, 11.885, 1.37]
      return {
        l,
        w,
        bands: rect(net - 6.4, alley, 12.8, w - 2 * alley),
        lines:
          rect(0, 0, l, w) +
          line(0, alley, l, alley) +
          line(0, w - alley, l, w - alley) +
          line(net, -0.5, net, w + 0.5) +
          line(net - 6.4, w / 2, net + 6.4, w / 2) +
          mirrored(l, (x) => [line(x(net - 6.4), alley, x(net - 6.4), w - alley)]),
      }
    }
    case 'table_tennis': {
      const [l, w] = [2.74, 1.525]
      return {
        l,
        w,
        bands: rect(l / 2, 0, l / 2, w),
        lines: rect(0, 0, l, w) + line(0, w / 2, l, w / 2) + line(l / 2, -0.08, l / 2, w + 0.08),
      }
    }
  }
}

export const COURTS = Object.fromEntries(COURT_KINDS.map((k) => [k, build(k)])) as Record<
  CourtKind,
  Court
>
