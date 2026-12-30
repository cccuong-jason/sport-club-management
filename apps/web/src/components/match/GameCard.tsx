/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable */
import { Icon } from '@/components/icons/Icon'
import type { ReactNode } from 'react'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import type { Fact, levelOf } from './card-text'
import { LevelMark } from './LevelMark'

/*
 * One game, one collectible card (ADR 0059; DESIGN.md section 9; CSS in styles/game-card.css). A
 * foil frame in the sport's colour, the title and the big time, the ball breaking out of the
 * frame, the venue, two or three facts, and one action with a shirt per place. Every card has
 * the same height. No money on it, and nothing about the host but their record: they are on the
 * game's own page.
 *
 * Only a drawing: no server or client code, no links and no translations. The server card
 * (MatchCard), the public pages and the create form's live preview share it. A part without data
 * is left out. Tilt and foil come from CardRow, for a mouse only.
 */

export type GameCardProps = {
  /** The sport's id: its court, ball and colours. */
  sport: string
  sportName: string
  /** Before the sport (which the ball shows too), when nothing above the card says the day. */
  day?: string | null
  title: ReactNode
  time: string
  cancelled?: boolean
  venue: {
    name: ReactNode
    /** The district. */
    note?: ReactNode
    /** On the right: how far it is. */
    side?: ReactNode
  }
  level: ReturnType<typeof levelOf> & { title: string }
  /** One or two beside the level (`factsOf`). */
  facts: Fact[]
  /** The action or the state at the bottom, drawn with GameAction. */
  children: ReactNode
  'aria-label': string
}

export function GameCard({
  sport,
  sportName,
  day,
  title,
  time,
  cancelled = false,
  venue,
  level,
  facts,
  children,
  ...rest
}: GameCardProps) {
  const { plate, ball } = sportArt(sport)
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
            <p>{day ? `${day}, ${sportName.toLocaleLowerCase()}` : sportName}</p>
            <h3 className={cn(cancelled && 'line-through')}>{title}</h3>
          </div>
          <span className="game-card-time" data-kickoff>
            {time}
          </span>
        </div>
        <div className="game-card-body">
          <div className="game-card-venue">
            <span className="game-card-mark" aria-hidden>
              <Icon upright name="place" />
            </span>
            <div className="min-w-0">
              <b>{venue.name}</b>
              {venue.note && <small>{venue.note}</small>}
            </div>
            {venue.side && <div className="game-card-side">{venue.side}</div>}
          </div>
          <dl className="game-card-facts">
            <div>
              <dt>{level.title}</dt>
              <dd>
                <LevelMark {...level} />
              </dd>
            </div>
            {facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>
                  <span aria-hidden={f.say ? true : undefined}>{f.value}</span>
                  {f.say && <span className="sr-only">{f.say}</span>}
                </dd>
              </div>
            ))}
          </dl>
          {children}
        </div>
      </div>
      {ball && <SportBall sport={sport} size={ball.onCard[2]} onCard />}
      <div className="game-card-foil" aria-hidden />
    </article>
  )
}
