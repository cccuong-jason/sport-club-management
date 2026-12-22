import type { VenueStatus } from '@scm/contract'
import type { ReactNode } from 'react'
import { Icon, SportIcon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { Distance } from './Distance'

/*
 * The parts of a match card (DESIGN.md section 9), shared by the full and the compact card and
 * the next-match hero. Plain sync components with no server imports. CSS: styles/match.css.
 */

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
  verified: ['text-success', 'verified'],
  multiSource: ['text-muted-foreground', 'done_all'],
  possiblyClosed: ['text-warning', 'warning'],
}

/** Venue trust from core as one small mark after the venue name, labelled for screen readers. */
export function TrustMark({
  trust,
  label,
  className,
}: {
  trust: TrustKey
  label: string
  className?: string
}) {
  const [colour, icon] = TRUST[trust]
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-flex shrink-0', colour, className)}
    >
      <Icon name={icon} className="size-full" />
    </span>
  )
}

/** The sport and the kind of game: "FOOTBALL · 7-A-SIDE". */
export function SportLine({
  sport,
  label,
  kind,
}: {
  sport: string
  label: string
  kind: string | null
}) {
  return (
    <span className="caps flex min-w-0 items-center gap-1.5 text-sm leading-none tracking-[0.08em] text-muted-foreground">
      <SportIcon sport={sport} className="size-4 shrink-0" />
      <span className="truncate py-0.5">
        <b className="font-bold text-foreground">{label}</b>
        {kind && ` · ${kind}`}
      </span>
    </span>
  )
}

/** A team's crest: its monogram on a plain shield. `open` is the side still to be taken. */
export function Shield({
  name,
  side,
  className,
}: {
  name: string
  side?: 'away' | 'open'
  className?: string
}) {
  return (
    <span className={cn('crest', className)} data-side={side} aria-hidden>
      {side === 'open' ? '?' : monogram(name)}
    </span>
  )
}

/** The kick-off time as white numerals on a black block, the day under it. */
export function Kickoff({
  time,
  day,
  large = false,
}: {
  time: string
  day: string | null
  large?: boolean
}) {
  return (
    <span
      data-kickoff
      className={cn(
        'block shrink-0 bg-board px-3.5 py-2 text-center text-board-foreground',
        large && 'card-wide:px-6 card-wide:py-2.5',
      )}
    >
      <span className={cn('numerals block text-[2.125rem]', large && 'card-wide:text-[3.5rem]')}>
        {time}
      </span>
      {day && (
        <span className="caps mt-1 block whitespace-nowrap text-xs leading-tight text-board-muted">
          {day}
        </span>
      )}
    </span>
  )
}

/** One square per place, filled when taken, then "8/10". Past 16 places only the count. */
export function Seats({
  filled,
  capacity,
  label,
}: {
  filled: number
  capacity: number
  label: string
}) {
  return (
    <span className="flex flex-wrap items-center gap-[3px]" role="img" aria-label={label}>
      {capacity <= 16 &&
        Array.from({ length: capacity }, (_, i) => (
          <span
            key={i}
            data-seat={i < filled ? 'taken' : 'open'}
            className={cn(
              'size-3',
              i < filled ? 'bg-foreground' : 'shadow-[inset_0_0_0_1.5px_hsl(var(--faint))]',
            )}
          />
        ))}
      <span
        className={cn(
          'caps text-sm leading-none tracking-[0.04em] text-muted-foreground',
          capacity <= 16 && 'ml-1.5',
        )}
      >
        {filled}/{capacity}
      </span>
    </span>
  )
}

const BANDS = [1, 2, 3, 4, 5] as const
/** Bar heights, ascending like a signal meter. */
const BAR = ['h-[7px]', 'h-[10px]', 'h-[13px]', 'h-4', 'h-[19px]'] as const

/**
 * The level as five ascending bars. When it fits, the lit bars turn green and the words say so;
 * otherwise the range follows ("2–4"). One label for screen readers.
 */
export function Level({
  min,
  max,
  label,
  ariaLabel,
  fitsLabel,
}: {
  min: number
  max: number
  /** The short range. */
  label: string
  /** The level in words. */
  ariaLabel: string
  /** Set only when the level fits the viewer or their team. */
  fitsLabel: string | null
}) {
  return (
    <span
      role="img"
      aria-label={fitsLabel ? `${ariaLabel}, ${fitsLabel}` : ariaLabel}
      className="flex shrink-0 items-center gap-1.5"
      data-fits={fitsLabel ? true : undefined}
    >
      <span className="flex items-end gap-0.5">
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'w-1.5',
              BAR[b - 1],
              b < min || b > max ? 'bg-surface-strong' : fitsLabel ? 'bg-success' : 'bg-foreground',
            )}
          />
        ))}
      </span>
      <span
        className={cn(
          'caps whitespace-nowrap text-sm leading-none',
          fitsLabel ? 'text-success' : 'text-muted-foreground',
        )}
      >
        {fitsLabel ?? label}
      </span>
    </span>
  )
}

/** "District 1 · 2.1 km": the place from data, the distance worked out on the device. */
export function Whereabouts({
  place,
  location,
  className,
  children,
}: {
  place: string | null
  location: { lat: number; lng: number } | null
  className?: string
  /** What follows on the same line, with its own separator. */
  children?: ReactNode
}) {
  if (!place && !location && !children) return null
  return (
    <span className={cn('flex min-w-0 items-center text-xs text-muted-foreground', className)}>
      {place && <span className="truncate">{place}</span>}
      {location && (
        <Distance lat={location.lat} lng={location.lng} separator={place ? ' · ' : ''} />
      )}
      {children}
    </span>
  )
}

export const teamName =
  'caps line-clamp-2 w-full break-words text-center text-[0.9375rem] leading-[1.15] tracking-[0.04em]'

/** A side of a head to head: the crest centred over the name. */
export function Side({ crest, children }: { crest: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      {crest}
      {children}
    </div>
  )
}
