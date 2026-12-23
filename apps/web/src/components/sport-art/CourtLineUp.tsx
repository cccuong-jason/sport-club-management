import type { CSSProperties, ReactNode } from 'react'
import { shirtScale, shirtsOf } from '@/lib/line-up'
import { cn } from '@/lib/utils'

/*
 * Who is on court (ADR 0060; CSS in styles/court-line-up.css): the sport's own court with its
 * right markings, tilted, and a shirt per place: filled when taken, dashed when free, the first
 * free one bobbing with a plus, yellow for the viewer. Plain SVG and CSS with no hooks, so a
 * server page and a client component can both draw it.
 *
 * Names: initials show only when the caller passes them, and a caller has them only when core's
 * buildGameView gave the viewer the line-up (they are in the game, or run it). Otherwise shirts
 * are blank and only the counts are said. The spots are for show; they are not positions.
 */

const TEE = 'M14 4 L4 11 L9 20 L13 17.5 V42 H33 V17.5 L37 20 L42 11 L32 4 C30 9 16 9 14 4Z'

/** A net across the middle, thicker than the lines. */
const Net = ({ d = 'M200 0V240' }: { d?: string }) => <path className="court-net" d={d} />

/** Each court from above, 400 by 240, lines inside a margin of 6. */
const COURTS: Record<string, ReactNode> = {
  football: (
    <>
      <path d="M6 6H394V234H6ZM200 6V234M6 62H64V178H6M394 62H336V178H394" />
      <circle cx="200" cy="120" r="38" />
    </>
  ),
  futsal: (
    <>
      <path d="M6 6H394V234H6ZM200 6V234M6 50A70 70 0 0 1 6 190M394 50A70 70 0 0 0 394 190" />
      <circle cx="200" cy="120" r="34" />
    </>
  ),
  badminton: (
    <>
      <path d="M6 6H394V234H6ZM6 24H394M6 216H394M30 6V234M370 6V234M140 6V234M260 6V234M6 120H140M260 120H394" />
      <Net />
    </>
  ),
  pickleball: (
    <>
      <path className="court-kitchen" d="M138 6H262V234H138Z" />
      <path d="M6 6H394V234H6ZM138 6V234M262 6V234M6 120H138M262 120H394" />
      <Net />
    </>
  ),
  tennis: (
    <>
      <path d="M6 6H394V234H6ZM6 34H394M6 206H394M104 34V206M296 34V206M104 120H296" />
      <Net />
    </>
  ),
  volleyball: (
    <>
      <path d="M6 6H394V234H6ZM136 6V234M264 6V234" />
      <Net />
    </>
  ),
  basketball: (
    <>
      <path d="M6 6H394V234H6ZM200 6V234M6 84H84V156H6M394 84H316V156H394M6 22H40A98 98 0 0 1 40 218H6M394 22H360A98 98 0 0 0 360 218H394" />
      <circle cx="200" cy="120" r="32" />
    </>
  ),
  table_tennis: (
    <>
      <path d="M60 40H340V200H60ZM60 120H340" />
      <Net d="M200 30V210" />
    </>
  ),
}
/** A sport without its own markings gets a plain field with a halfway line. */
const PLAIN = <path d="M6 6H394V234H6ZM200 6V234" />

function Tee({
  className,
  style,
  text,
}: {
  className: string
  style: CSSProperties
  text?: ReactNode
}) {
  return (
    <span className={cn('shirt', className)} style={style}>
      <svg viewBox="0 0 46 46" focusable="false">
        <path d={TEE} />
      </svg>
      {text && <b>{text}</b>}
    </span>
  )
}

export type ViewerOnCourt =
  /** Holds one of the taken places. */
  | 'in'
  /** Waits beside the court: on the waitlist, or asked and not answered yet. */
  | 'waiting'
  | null

export function CourtLineUp({
  sport,
  capacity,
  taken,
  you = null,
  youLabel,
  initials,
  drop = false,
  scale: size,
  label,
  className,
}: {
  sport: string
  capacity: number
  /** Places taken, the viewer's included. */
  taken: number
  you?: ViewerOnCourt
  /** The word on the viewer's shirt ("You"). */
  youLabel: string
  /** The other players' initials, for a viewer who may see them; never derived here. */
  initials?: readonly string[]
  /** The viewer's shirt drops in: only right after a join. */
  drop?: boolean
  /** Shirt size; by default from the number of places. */
  scale?: number
  /** The line-up in words: how many of how many. */
  label: string
  className?: string
}) {
  const known = sport in COURTS
  const scale = size ?? shirtScale(capacity)
  const shirts = shirtsOf({ capacity, taken, onCourt: you === 'in', initials })
  const at = (x: number, y: number, s = scale) =>
    ({ left: `${x}%`, top: `${y}%`, '--shirt': s }) as CSSProperties
  return (
    <div
      role="img"
      aria-label={label}
      data-line-up={`${taken}/${capacity}`}
      className={cn('court', className)}
      style={
        {
          '--court': `hsl(var(--court-${known ? sport.replace('_', '-') : 'other'}))`,
        } as CSSProperties
      }
    >
      <div className="court-plane">
        <svg viewBox="0 0 400 240" preserveAspectRatio="none" focusable="false">
          <rect x="-14" y="-14" width="428" height="268" rx="16" />
          <g>{COURTS[sport] ?? PLAIN}</g>
        </svg>
        {shirts.map((s, i) => (
          <Tee
            key={i}
            className={cn(
              s.kind === 'free' && 'shirt-free',
              s.kind === 'you' && 'shirt-you',
              s.kind === 'you' && drop && 'shirt-drop',
              s.dark && 'shirt-dark',
              s.next && you === null && 'shirt-next',
            )}
            style={at(s.x, s.y)}
            text={
              s.kind === 'you' ? youLabel : s.next && you === null ? '+' : (s.initial ?? undefined)
            }
          />
        ))}
        {you === 'waiting' && (
          <Tee
            className={cn('shirt-you', drop && 'shirt-drop')}
            style={at(50, 112, Math.min(0.8, scale + 0.14))}
            text={youLabel}
          />
        )}
      </div>
    </div>
  )
}

/**
 * A match between two teams on the same court: the host's shirt with its monogram, and the side
 * still open. How many players a team brings is not known, so there is one shirt per team.
 */
export function CourtTeams({
  sport,
  host,
  label,
}: {
  sport: string
  /** The host team's monogram. */
  host: string
  label: string
}) {
  return (
    <CourtLineUp
      sport={sport}
      capacity={2}
      taken={1}
      initials={[host]}
      youLabel=""
      scale={1.35}
      label={label}
    />
  )
}
