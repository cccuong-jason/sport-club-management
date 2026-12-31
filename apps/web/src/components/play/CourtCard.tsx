import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import { SportBall } from '@/components/sport-art/SportArt'
import type { SeatsOf } from '@/lib/seats'
import { courtStyle, LineUp } from './Court'
import { Levels } from './LevelPicture'

/**
 * The card of a game: one court in the sport's own colour with the time, the day, the ball and the
 * line-up, and below it one sentence, the venue, the levels and one button. Only a drawing: words come
 * in as props, so the server's card and the create form's review share it. The names of the players are
 * not on it, and money is not either (the confirm step says it).
 */
export function CourtCard({
  sport,
  sportName,
  time,
  when,
  title,
  left,
  say,
  venue,
  levels,
  levelSay,
  places,
  teams,
  alone = false,
  cancelled = false,
  heading: Heading = 'h3',
  children,
  ...rest
}: {
  sport: string
  /** The sport in words, for those who do not see its ball and court. */
  sportName: string
  time: string
  /** "Tonight, 90 minutes". */
  when: string
  title: ReactNode
  /** "2 places left", in the title's line. */
  left?: ReactNode
  say: ReactNode
  venue: { name: ReactNode; note?: ReactNode }
  levels: { min: number; max: number }
  /** How the levels compare with the viewer's, when that is known. */
  levelSay?: ReactNode
  places: SeatsOf
  teams?: readonly [string, string]
  /** The only card of its screen: its big time leans. Where several show, all stand upright. */
  alone?: boolean
  cancelled?: boolean
  heading?: 'h2' | 'h3'
  /** One button, or the state in words. */
  children?: ReactNode
  'aria-label': string
}) {
  return (
    <article
      {...rest}
      data-match-card
      data-off={cancelled || undefined}
      className="court-card"
      style={courtStyle(sport)}
    >
      <div className="court">
        <div className="court-head">
          <p>
            <b className="court-kick" data-alone={alone || undefined} data-kickoff>
              {time}
            </b>
            <span>{when}</span>
            <span className="sr-only">{sportName}</span>
          </p>
          <SportBall sport={sport} size={72} />
        </div>
        <LineUp sport={sport} teams={teams} {...places} />
      </div>
      <div className="court-body">
        <div className="court-title">
          <Heading>{title}</Heading>
          {left && <b>{left}</b>}
        </div>
        <p className="panel-say">{say}</p>
        <p className="court-venue">
          <Icon name="place" upright />
          <span>
            <strong>{venue.name}</strong>
            {venue.note && <span>{venue.note}</span>}
          </span>
        </p>
        <Levels sport={sport} {...levels} />
        {levelSay && <p className="court-level-say">{levelSay}</p>}
        {children}
      </div>
    </article>
  )
}
