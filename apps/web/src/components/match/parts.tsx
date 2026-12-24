import type { VenueStatus } from '@scm/contract'
import { Icon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'

/*
 * Small parts shared by cards, lists and the map (DESIGN.md section 9): the venue's trust mark and
 * a team's crest. Plain sync components with no server imports. CSS: styles/match.css.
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
