import { MapPin, ShieldCheck, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { SportBall, SportCourt, sportStyle } from '@/components/sport-art/SportArt'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'

/*
 * What a match card draws (ADR 0059), with its words passed in: the server card (MatchCard) and
 * the create form's live preview share it, so the two can never look different.
 */

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li>
      {icon}
      {children}
    </li>
  )
}

export function MatchCardFace({
  sport,
  sportName,
  kind,
  time,
  day,
  title,
  cancelled = false,
  venue,
  host,
  level,
  children,
  ...rest
}: {
  /** The sport's id: its court, ball and colours. */
  sport: string
  sportName: string
  /** The format; null when it would repeat the sport's name. */
  kind: string | null
  time: string
  /** Null when the heading above already says the day. */
  day: string | null
  title: ReactNode
  cancelled?: boolean
  venue: ReactNode
  /** Null when the host's record is not known. */
  host: ReactNode | null
  level: ReactNode
  /** The action or the state, at the bottom. */
  children?: ReactNode
  'aria-label': string
  /** The ball drops in (CardRow sets it when a card comes into view). */
  'data-in'?: ''
}) {
  const { ball } = sportArt(sport)
  return (
    <article {...rest} style={sportStyle(sport)} data-match-card className="match-card">
      <SportCourt sport={sport} />
      {ball && <SportBall sport={sport} size={ball.onCard[2]} onCard />}
      <p className="match-card-top">
        <b>{sportName}</b>
        {kind && <span>{kind}</span>}
      </p>

      <p className="flex items-baseline justify-between gap-3">
        <span className="match-card-time" data-kickoff>
          {time}
        </span>
        {day && <span className="truncate text-sm font-medium">{day}</span>}
      </p>
      <h3 className={cn('match-card-title', cancelled && 'line-through')}>{title}</h3>
      <ul className="match-card-facts">
        <Fact icon={<MapPin aria-hidden />}>{venue}</Fact>
        {host && <Fact icon={<ShieldCheck aria-hidden />}>{host}</Fact>}
        <Fact icon={<UserRound aria-hidden />}>{level}</Fact>
      </ul>
      {children}
    </article>
  )
}
