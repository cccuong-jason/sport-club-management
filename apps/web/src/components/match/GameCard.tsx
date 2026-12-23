/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable */
import { MapPin } from 'lucide-react'
import type { ReactNode } from 'react'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import { Shirts, type Places } from './Shirts'

/*
 * One game, one collectible card (ADR 0059; DESIGN.md section 9; CSS in styles/game-card.css). A
 * foil frame in the sport's colour, the title and the big time, the ball breaking out of the
 * frame, a shirt per place, the host, the venue, three facts and one action. Every card is 516px
 * high. No money on it.
 *
 * Only a drawing: no server or client code, no links and no translations. The server card
 * (MatchCard), the public pages and the create form's live preview share it. A part without data
 * is left out. Tilt and foil come from CardRow, for a mouse only.
 */

type Row = {
  name: ReactNode
  note?: ReactNode
  /** On the right: a figure or a few words. */
  side?: ReactNode
}

export type GameCardProps = {
  /** The sport's id: its court, ball and colours. */
  sport: string
  sportName: string
  /** After the sport, when nothing above the card says the day. */
  day?: string | null
  title: ReactNode
  time: string
  cancelled?: boolean
  places: Places
  /** The places in words: "3 of 4 places taken". */
  placesLabel: string
  /** "You", on the viewer's shirt. */
  you: string
  host: Row & { initial: string }
  venue: Row
  /** At most three; one without a value is left out. */
  facts: { label: string; value: ReactNode }[]
  /** The action or the state at the bottom, drawn with GameAction. */
  children: ReactNode
  'aria-label': string
}

/** A figure over its unit: "96%" "on time". */
export function Figure({ value, unit }: { value: ReactNode; unit: ReactNode }) {
  return (
    <>
      <strong>{value}</strong> <small>{unit}</small>
    </>
  )
}

export function GameCard({
  sport,
  sportName,
  day,
  title,
  time,
  cancelled = false,
  places,
  placesLabel,
  you,
  host,
  venue,
  facts,
  children,
  ...rest
}: GameCardProps) {
  const { plate, ball } = sportArt(sport)
  const shown = facts.filter((f) => f.value)
  return (
    <article
      {...rest}
      style={sportStyle(sport)}
      data-match-card
      data-cancelled={cancelled || undefined}
      className="game-card"
    >
      <div className="game-card-face">
        <div className="game-card-art" aria-hidden>
          {plate && (
            <img
              src={plate.src}
              srcSet={plate.srcSet}
              sizes={`${plate.onCard[2]}px`}
              width={plate.width}
              height={plate.height}
              alt=""
              loading="lazy"
              decoding="async"
              style={{ right: plate.onCard[0], top: plate.onCard[1], width: plate.onCard[2] }}
            />
          )}
          <i />
          <i />
          <i />
        </div>
        <div className="game-card-head">
          <div className="min-w-0">
            <p>{[sportName, day].filter(Boolean).join(', ')}</p>
            <h3 className={cn(cancelled && 'line-through')}>{title}</h3>
          </div>
          <span className="game-card-time" data-kickoff>
            {time}
          </span>
        </div>
        <div className="game-card-body">
          <div className="game-card-row">
            <span className="game-card-mark" aria-hidden>
              {host.initial}
            </span>
            <div className="min-w-0">
              <b>{host.name}</b>
              {host.note && <small>{host.note}</small>}
            </div>
            {host.side && (
              <div className="game-card-side" data-trust>
                {host.side}
              </div>
            )}
          </div>
          <div className="game-card-row">
            <span className="game-card-mark" aria-hidden>
              <MapPin />
            </span>
            <div className="min-w-0">
              <b>{venue.name}</b>
              {venue.note && <small>{venue.note}</small>}
            </div>
            {venue.side && <div className="game-card-side">{venue.side}</div>}
          </div>
          {shown.length > 0 && (
            <dl className="game-card-facts">
              {shown.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {children}
        </div>
      </div>
      {ball && <SportBall sport={sport} size={ball.onCard[2]} onCard />}
      {/* In front of the ball: a covered shirt would be a player nobody sees. */}
      <Shirts places={places} label={placesLabel} you={you} />
      <div className="game-card-foil" aria-hidden />
    </article>
  )
}
