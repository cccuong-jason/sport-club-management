import type { ReactNode } from 'react'
import type { GameCount } from './GameAction'
import { ShirtLine } from './Shirts'

/**
 * One game as a calm panel (ADR 0078): its day as a calendar sheet, the time, title and place, one
 * sentence that says for whom it is, a shirt per place, and its one supporting action. Only a drawing, like
 * `GameCard`: words come in as props, so the server card and the create form's preview share it.
 */
export function CalmCard({
  day,
  time,
  title,
  place,
  say,
  count,
  countLabel,
  you,
  cancelled = false,
  children,
  ...rest
}: {
  /** A `<DateBlock>`. */
  day?: ReactNode
  time: string
  title: ReactNode
  /** The venue, its district and how far it is. */
  place: ReactNode
  say: string
  count: GameCount
  /** "3 of 5 places taken". */
  countLabel: string
  you: string
  cancelled?: boolean
  /** The action or the state, in a `.game-action`; nothing in a preview. */
  children?: ReactNode
  'aria-label': string
}) {
  const taken = count.taken + (count.kept ? 1 : 0)
  return (
    <article
      {...rest}
      data-match-card
      data-tone={cancelled ? 'past' : undefined}
      className="panel calm-card"
    >
      <div className="calm-head">
        {day}
        <div className="min-w-0">
          <p className="calm-time" data-kickoff>
            {time}
          </p>
          <h3>{title}</h3>
          <p className="calm-place">{place}</p>
        </div>
      </div>
      <p className="panel-say">{say}</p>
      {count.capacity !== null && (
        <p className="next-shirts">
          <ShirtLine places={count} label={countLabel} you={you} className="game-shirts" />
          <b aria-hidden>
            {taken}/{count.capacity} {count.unit}
          </b>
        </p>
      )}
      {children}
    </article>
  )
}
