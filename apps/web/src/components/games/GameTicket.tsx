import type { CSSProperties, ReactNode } from 'react'
import { Kickoff } from '@/components/match/parts'
import { Tag, type Tone } from '@/components/match/Tag'
import { sportBar } from '@/lib/sport'

/*
 * The game page's ticket for the viewer's place (ADR 0053), built from the match card's v5 parts
 * (DESIGN.md section 9): the cut card with the sport's bar, the kick-off block and status tags.
 * No money on it: the price is in the game's rules, the amount due in the payment panel. Server
 * component, no client script.
 */

export type TicketBadge = { key: string; tone: Tone; label: string }

export function PlaceTicket({
  sport,
  label,
  headline,
  note,
  badges,
  clock,
}: {
  sport: string
  /** The small caps line, the panel's name ("Your ticket"). */
  label: string
  headline: string
  note?: ReactNode
  badges: TicketBadge[]
  /** The kick-off time and its day ("Tonight", or the weekday and date). */
  clock: { time: string; day: string }
}) {
  return (
    <div className="mc-wrap">
      <div
        style={sportBar(sport) as CSSProperties}
        className="cut-card flex items-center gap-4 p-4 sm:gap-5 sm:p-5"
      >
        <Kickoff time={clock.time} day={clock.day} />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="caps text-xs text-muted-foreground">{label}</p>
          <p className="text-lg font-bold leading-tight sm:text-xl">{headline}</p>
          {badges.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {badges.map((b) => (
                <li key={b.key}>
                  <Tag tone={b.tone}>{b.label}</Tag>
                </li>
              ))}
            </ul>
          )}
          {note && <div className="text-sm">{note}</div>}
        </div>
      </div>
    </div>
  )
}
