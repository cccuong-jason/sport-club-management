import type { ReactNode } from 'react'
import { Tag, type Tone } from '@/components/match/Tag'
import { sportStyle } from '@/components/sport-art/SportArt'

/*
 * The game page's panel for the viewer's place (ADR 0053, look ADR 0060): the place in words on
 * the sport's tint, with its tags. The kick-off is in the hero, the price in "before you go", the
 * amount due in the payment panel. Server component, no client script.
 */

export type TicketBadge = { key: string; tone: Tone; label: string }

export function PlaceTicket({
  sport,
  label,
  headline,
  badges,
  children,
}: {
  sport: string
  /** The panel's name ("Your ticket"). */
  label: string
  headline: string
  badges: TicketBadge[]
  /** What happens next, and the buttons. */
  children?: ReactNode
}) {
  return (
    <div style={sportStyle(sport)} className="place-panel space-y-3">
      <div>
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <p className="place-panel-title">{headline}</p>
      </div>
      {badges.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {badges.map((b) => (
            <li key={b.key}>
              <Tag tone={b.tone}>{b.label}</Tag>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  )
}
