import type { MatchPitchType } from '@scm/contract'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/*
 * Top-down courts, drawn (not icons) in metres at their true proportions, length along x.
 * Sizes follow each sport's rules; Vietnamese 5- and 7-a-side pitches have no single standard,
 * so they use the common 20 x 40 m and 30 x 50 m rentals. Lines keep a constant on-screen width
 * whatever the scale. A card can draw on top of a court in the same metre space (`children`).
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
  if (pitchType) return PITCH_COURT[pitchType]
  if (sport === 'football') return 'football_7'
  return (COURT_KINDS as readonly string[]).includes(sport) ? (sport as CourtKind) : null
}

/** Length and width in metres. */
export const COURT_SIZE: Record<CourtKind, { l: number; w: number }> = {
  football_11: { l: 105, w: 68 },
  football_7: { l: 50, w: 30 },
  football_5: { l: 40, w: 20 },
  futsal: { l: 40, w: 20 },
  volleyball: { l: 18, w: 9 },
  basketball: { l: 28, w: 15 },
  badminton: { l: 13.4, w: 6.1 },
  pickleball: { l: 13.41, w: 6.1 },
  tennis: { l: 23.77, w: 10.97 },
  table_tennis: { l: 2.74, w: 1.525 },
}

type El = { d: string } | { cx: number; cy: number; r: number; dot?: boolean }

const line = (x1: number, y1: number, x2: number, y2: number): El => ({
  d: `M${x1} ${y1}L${x2} ${y2}`,
})
const rect = (x: number, y: number, w: number, h: number): El => ({
  d: `M${x} ${y}h${w}v${h}h${-w}Z`,
})
const circle = (cx: number, cy: number, r: number): El => ({ cx, cy, r })
const spot = (cx: number, cy: number, r: number): El => ({ cx, cy, r, dot: true })

/** Both halves of a symmetric court: `half` draws the left one, mirrored for the right. */
function mirrored(l: number, half: (x: (v: number) => number) => El[]): El[] {
  return [...half((v) => v), ...half((v) => l - v)]
}

/** Penalty box, goal area (when `small` > 0), spot and arc (when `arc` reaches out) of each end. */
function footballEnds(
  l: number,
  w: number,
  box: number,
  boxW: number,
  small: number,
  smallW: number,
  spotAt: number,
  arc: number,
) {
  return mirrored(l, (x) => {
    const dir = x(0) === 0 ? 1 : -1
    const els: El[] = [
      { d: `M${x(0)} ${(w - boxW) / 2}H${x(box)}V${(w + boxW) / 2}H${x(0)}` },
      spot(x(spotAt), w / 2, Math.max(0.25, l / 200)),
    ]
    if (small > 0)
      els.push({ d: `M${x(0)} ${(w - smallW) / 2}H${x(small)}V${(w + smallW) / 2}H${x(0)}` })
    // The arc outside the box, centred on the spot.
    const dx = box - spotAt
    if (arc > dx) {
      const dy = Math.sqrt(arc * arc - dx * dx)
      els.push({
        d: `M${x(box)} ${w / 2 - dy}A${arc} ${arc} 0 0 ${dir === 1 ? 1 : 0} ${x(box)} ${w / 2 + dy}`,
      })
    }
    return els
  })
}

function geometry(kind: CourtKind): El[] {
  const { l, w } = COURT_SIZE[kind]
  const outline = rect(0, 0, l, w)
  switch (kind) {
    case 'football_11':
      return [
        outline,
        line(l / 2, 0, l / 2, w),
        circle(l / 2, w / 2, 9.15),
        spot(l / 2, w / 2, 0.5),
        ...footballEnds(l, w, 16.5, 40.32, 5.5, 18.32, 11, 9.15),
      ]
    case 'football_7':
      return [
        outline,
        line(l / 2, 0, l / 2, w),
        circle(l / 2, w / 2, 5),
        spot(l / 2, w / 2, 0.3),
        ...footballEnds(l, w, 8, 16, 3, 8, 7, 5),
      ]
    case 'football_5':
      return [
        outline,
        line(l / 2, 0, l / 2, w),
        circle(l / 2, w / 2, 3),
        spot(l / 2, w / 2, 0.25),
        ...footballEnds(l, w, 6, 12, 0, 0, 6, 0),
      ]
    case 'futsal': {
      // Penalty area: quarter circles of 6 m from each post, joined by a 3.16 m line.
      const post = 1.5
      return [
        outline,
        line(l / 2, 0, l / 2, w),
        circle(l / 2, w / 2, 3),
        spot(l / 2, w / 2, 0.2),
        ...mirrored(l, (x) => {
          const right = x(0) !== 0
          const sweep = right ? 0 : 1
          return [
            {
              d: `M${x(0)} ${w / 2 - post - 6}A6 6 0 0 ${sweep} ${x(6)} ${w / 2 - post}V${w / 2 + post}A6 6 0 0 ${sweep} ${x(0)} ${w / 2 + post + 6}`,
            },
            spot(x(6), w / 2, 0.2),
            spot(x(10), w / 2, 0.2),
          ]
        }),
      ]
    }
    case 'volleyball':
      return [
        outline,
        line(l / 2, -0.4, l / 2, w + 0.4),
        line(l / 2 - 3, 0, l / 2 - 3, w),
        line(l / 2 + 3, 0, l / 2 + 3, w),
      ]
    case 'basketball': {
      const hoop = 1.575
      const r3 = 6.75
      const corner = 0.9
      const cx = hoop + Math.sqrt(r3 * r3 - (w / 2 - corner) ** 2)
      return [
        outline,
        line(l / 2, 0, l / 2, w),
        circle(l / 2, w / 2, 1.8),
        ...mirrored(l, (x) => {
          const sweep = x(0) === 0 ? 1 : 0
          return [
            { d: `M${x(0)} ${(w - 4.9) / 2}H${x(5.8)}V${(w + 4.9) / 2}H${x(0)}` },
            circle(x(5.8), w / 2, 1.8),
            circle(x(hoop), w / 2, 0.23),
            {
              d: `M${x(0)} ${corner}H${x(cx)}A${r3} ${r3} 0 0 ${sweep} ${x(cx)} ${w - corner}H${x(0)}`,
            },
          ]
        }),
      ]
    }
    case 'badminton': {
      const net = l / 2
      return [
        outline,
        line(0, 0.46, l, 0.46),
        line(0, w - 0.46, l, w - 0.46),
        line(net, -0.3, net, w + 0.3),
        ...mirrored(l, (x) => [
          line(x(net - 1.98), 0, x(net - 1.98), w),
          line(x(0.76), 0, x(0.76), w),
          line(x(0), w / 2, x(net - 1.98), w / 2),
        ]),
      ]
    }
    case 'pickleball': {
      const net = l / 2
      return [
        outline,
        line(net, -0.3, net, w + 0.3),
        ...mirrored(l, (x) => [
          line(x(net - 2.13), 0, x(net - 2.13), w),
          line(x(0), w / 2, x(net - 2.13), w / 2),
        ]),
      ]
    }
    case 'tennis': {
      const net = l / 2
      const alley = 1.37
      return [
        outline,
        line(0, alley, l, alley),
        line(0, w - alley, l, w - alley),
        line(net, -0.5, net, w + 0.5),
        line(net - 6.4, w / 2, net + 6.4, w / 2),
        ...mirrored(l, (x) => [
          line(x(net - 6.4), alley, x(net - 6.4), w - alley),
          line(x(0), w / 2, x(0.3), w / 2),
        ]),
      ]
    }
    case 'table_tennis':
      return [outline, line(0, w / 2, l, w / 2), line(l / 2, -0.08, l / 2, w + 0.08)]
  }
}

/**
 * A court seen from above. The surface takes the current text colour (`text-sport-*`), the lines
 * the family foreground. `children` draw in the court's metre space (0..l, 0..w).
 */
export function Court({
  kind,
  className,
  children,
}: {
  kind: CourtKind
  className?: string
  children?: ReactNode
}) {
  const { l, w } = COURT_SIZE[kind]
  const m = Math.max(l, w) * 0.05
  return (
    <svg
      viewBox={`${-m} ${-m} ${l + 2 * m} ${w + 2 * m}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
      focusable="false"
      className={cn('block', className)}
    >
      <rect x={0} y={0} width={l} height={w} className="fill-current" />
      <g className="fill-none stroke-family-foreground/55">
        {geometry(kind).map((e, i) =>
          'd' in e ? (
            <path key={i} d={e.d} strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
          ) : (
            <circle
              key={i}
              cx={e.cx}
              cy={e.cy}
              r={e.r}
              strokeWidth={1.25}
              vectorEffect="non-scaling-stroke"
              className={e.dot ? 'fill-family-foreground/55 stroke-none' : undefined}
            />
          ),
        )}
      </g>
      {children}
    </svg>
  )
}
