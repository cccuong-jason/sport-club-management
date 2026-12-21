import type { VenueStatus } from '@scm/contract'
import { GlyphIcon, Icon, type Glyph } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { BAND_BG, monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { COURT_SIZE, Court, type CourtKind } from './Court'
import { FIELD_POSITIONS, type FieldPosition } from './data'

/*
 * The parts of a Floodlight match card (DESIGN.md section 9), shared by the full card, the
 * compact card, the next-match card and the map's popup. Plain sync components with no server
 * imports, so a client component may use them too. The CSS is styles/floodlight.css.
 */

const BANDS = [1, 2, 3, 4, 5] as const

export type TrustKey = 'verified' | 'multiSource' | 'possiblyClosed'

/** The trust mark a venue status earns, if any (its label is `Match.venueTrust.<key>`). */
export function trustKeyOf(status: VenueStatus | null): TrustKey | null {
  if (!status || status === 'unverified') return null
  return status === 'possibly_closed'
    ? 'possiblyClosed'
    : status === 'multi_source'
      ? 'multiSource'
      : 'verified'
}

const TRUST: Record<TrustKey, [string, MaterialSymbol]> = {
  verified: ['text-glow-ok', 'verified'],
  multiSource: ['text-night-muted', 'done_all'],
  possiblyClosed: ['text-glow-warn', 'warning'],
}

/**
 * Venue trust from core as one small mark after the venue name, labelled for screen readers.
 * `onPage` swaps the night glow colours for the page's own (a row on a light page).
 */
export function TrustMark({
  trust,
  label,
  onPage = false,
  className,
}: {
  trust: TrustKey
  label: string
  onPage?: boolean
  className?: string
}) {
  const [colour, icon] = TRUST[trust]
  const pageColour =
    trust === 'verified'
      ? 'text-success'
      : trust === 'possiblyClosed'
        ? 'text-warning'
        : 'text-muted-foreground'
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-flex shrink-0', onPage ? pageColour : colour, className)}
    >
      <Icon name={icon} className="size-full" />
    </span>
  )
}

// ---------------------------------------------------------------------------
// Parts of the stage

/** Our own metallic shield with the team's monogram. */
export function Shield({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('fl-shield', className)} aria-hidden>
      <span className="fl-shield-metal" />
      <span className="fl-shield-face" />
      <span className="fl-shield-mark text-base card-wide:text-xl">{monogram(name)}</span>
    </span>
  )
}

const SHIELD_PATH =
  'M32 1 41 6h17a2 2 0 0 1 2 2v29c0 16-13 27-28 34C17 64 4 53 4 37V8a2 2 0 0 1 2-2h17Z'

/** The open slot: the same shield, dashed and glowing, a "?" that breathes. */
export function Slot({ className }: { className?: string }) {
  return (
    <span className={cn('fl-slot relative grid aspect-[64/72] place-items-center', className)}>
      <svg viewBox="0 0 64 72" aria-hidden focusable="false" className="absolute inset-0 size-full">
        <path
          d={SHIELD_PATH}
          className="fill-signal/[0.06] stroke-current"
          strokeWidth={2}
          strokeDasharray="5 3.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        aria-hidden
        className="fl-slot-mark fl-pulse relative -mt-[8%] text-2xl card-wide:text-3xl"
      >
        ?
      </span>
    </span>
  )
}

/**
 * The kick-off clock: lit digits in a housing; under them the day (today, tomorrow or the weekday),
 * the date and, on a wide card, the end time.
 */
export function Led({
  time,
  sub,
  compact = false,
  large = false,
}: {
  time: string
  /** The caption: the day and date, then (on a wide card) the end time, if any. */
  sub: { date: string; end: string }
  compact?: boolean
  /** The next-match card's clock: the biggest digits. */
  large?: boolean
}) {
  return (
    <span
      className={cn(
        'fl-led flex flex-col items-center px-2.5 pb-1 pt-1.5 card-wide:px-3',
        large && 'card-wide:px-5 card-wide:pb-2 card-wide:pt-2.5',
      )}
    >
      <span
        className={cn(
          'fl-led-digits relative',
          large
            ? 'text-[2rem] card-wide:text-[3.5rem]'
            : compact
              ? 'text-[1.4rem] card-wide:text-[2.1rem]'
              : 'text-[1.8rem] card-wide:text-[2.5rem]',
        )}
      >
        {time}
      </span>
      <span className="fl-caps relative mt-1 whitespace-nowrap text-[0.625rem] tracking-[0.12em] text-led-dim card-wide:text-[0.6875rem]">
        {sub.date}
        {sub.end && <span className="card-narrow:hidden"> · {sub.end}</span>}
      </span>
    </span>
  )
}

/**
 * Five pips, the post's bands lit in their band colour, and the level in words. When the level
 * fits the viewer's team the band and words turn lime, with a check and a spoken "fits" (colour
 * is never the only signal); there is no separate fit badge.
 */
export function Level({
  min,
  max,
  label,
  fits = false,
  fitsLabel,
  inline = false,
}: {
  min: number
  max: number
  label: string
  fits?: boolean
  fitsLabel: string
  /** In the venue row: no pips on a phone, and the words may truncate. */
  inline?: boolean
}) {
  return (
    <span
      className={cn(
        'inline-flex min-w-0 max-w-full items-center gap-1.5',
        // On the stage the column can be tighter than pips and words side by side (a 28rem
        // card): the words wrap under the pips rather than spill.
        inline ? 'shrink' : 'flex-wrap justify-center gap-y-0.5',
      )}
      data-fits={fits || undefined}
    >
      <span className={cn('flex shrink-0 gap-0.5', inline && 'card-narrow:hidden')} aria-hidden>
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'h-1 w-2 rounded-full card-wide:w-2.5',
              b >= min && b <= max ? (fits ? 'bg-signal' : BAND_BG[b]) : 'bg-night-text/20',
            )}
          />
        ))}
      </span>
      <span
        className={cn(
          'inline-flex min-w-0 max-w-full items-center gap-0.5 whitespace-nowrap text-[0.6875rem] font-semibold',
          // On the stage the words sit on the pitch, brighter than the muted venue row.
          fits ? 'text-signal' : inline ? 'text-night-muted' : 'text-night-text/90',
        )}
      >
        {fits && <Icon name="check_circle" className="size-3 shrink-0" />}
        <span className="truncate">{label}</span>
        {fits && <span className="sr-only">, {fitsLabel}</span>}
      </span>
    </span>
  )
}

export const teamName =
  'fl-caps fl-lift line-clamp-2 w-full break-words text-center text-[0.6875rem] leading-tight tracking-[0.05em] card-wide:text-[0.8125rem] card-wide:tracking-[0.1em]'

const RACKET = new Set(['badminton', 'pickleball', 'tennis', 'table_tennis'])
export const glyphOf = (sport: string): Glyph =>
  RACKET.has(sport) ? 'personRacket' : 'personStanding'

/** A row of players: lit for a taken place, a dim ghost for an open one. */
export function People({
  glyph,
  filled,
  total,
  className,
}: {
  glyph: Glyph
  filled: number
  total: number
  className?: string
}) {
  return (
    <span className={cn('flex justify-center gap-0.5', total > 2 && 'flex-wrap')} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <GlyphIcon
          key={i}
          name={glyph}
          className={cn(className, i < filled ? 'fl-person' : 'fl-ghost')}
        />
      ))}
    </span>
  )
}

/** Lines of a formation per pitch: goalkeeper, defence, midfield, attack. */
const FORMATION: Partial<Record<CourtKind, readonly [number, number, number, number]>> = {
  football_11: [1, 4, 4, 2],
  football_7: [1, 2, 3, 1],
  football_5: [1, 2, 1, 1],
  futsal: [1, 2, 1, 1],
}
const LINE_X = [0.07, 0.28, 0.52, 0.76] as const

/** A team short of players, drawn on the pitch: players lit, missing positions as lime rings. */
function Formation({ court, needed }: { court: CourtKind; needed: FieldPosition[] }) {
  const lines = FORMATION[court]
  if (!lines) return null
  const { l, w } = COURT_SIZE[court]
  const r = w * 0.06
  const missing = new Map<FieldPosition, number>()
  for (const p of needed) missing.set(p, (missing.get(p) ?? 0) + 1)
  return (
    <>
      {FIELD_POSITIONS.map((pos, li) => {
        const n = lines[li]!
        const open = Math.min(missing.get(pos) ?? 0, n)
        return Array.from({ length: n }, (_, i) => {
          const cx = l * LINE_X[li]!
          const cy = (w * (i + 1)) / (n + 1)
          return i >= n - open ? (
            <circle
              key={`${pos}-${i}`}
              cx={cx}
              cy={cy}
              r={r * 1.4}
              strokeWidth={2.5}
              strokeDasharray="3 2"
              vectorEffect="non-scaling-stroke"
              className="fill-signal/20 stroke-signal"
            />
          ) : (
            <g key={`${pos}-${i}`}>
              <circle cx={cx} cy={cy} r={r * 1.3} className="fill-glow-people/30" />
              <circle cx={cx} cy={cy} r={r * 0.7} className="fill-night-text" />
            </g>
          )
        })
      })}
    </>
  )
}

/**
 * The night stadium behind the card: the sport's surface in perspective (its real court lines,
 * a lineup's formation on it), two beams and their lamps, the vignette and the grain.
 */
export function Stadium({
  court,
  needed,
}: {
  court: CourtKind | null
  needed: FieldPosition[] | null
}) {
  const grass = court !== null && court.startsWith('football')
  return (
    <div className="fl-layer" aria-hidden>
      <div className="fl-plane" data-surface={grass ? 'grass' : 'floor'}>
        {court && (
          <Court
            kind={court}
            className={cn(
              'absolute inset-x-[7%] inset-y-[10%]',
              grass ? 'text-transparent' : 'text-[hsl(var(--fl-lit)/0.55)]',
            )}
          >
            {needed && <Formation court={court} needed={needed} />}
          </Court>
        )}
      </div>
      <div className="fl-beam" data-side="l" />
      <div className="fl-beam" data-side="r" />
      <div className="fl-layer fl-vignette" />
      <div className="fl-layer fl-grain" />
      <div className="fl-lamp" data-side="l" />
      <div className="fl-lamp" data-side="r" />
    </div>
  )
}
