import type { ReactNode } from 'react'
import { CourtTile } from './Court'

/**
 * The one row for a game or a match in every list: the time on the sport's court, against or with
 * whom, what kind of game, where and until when, and how it stands for the viewer. Put rows in a
 * `<ul className="game-rows">`. `wrap` makes the whole row a link; buttons go in `children`, under it.
 */
export function GameRow({
  sport,
  sportName,
  time,
  day,
  title,
  kind,
  place,
  status,
  off = false,
  need,
  wrap = (row) => <div className="game-row">{row}</div>,
  children,
}: {
  sport: string
  /** For screen readers; a reader who sees has the ball and the court. */
  sportName: string
  time: string
  /** "Sat 02/01", where the list holds more than one day. */
  day?: string
  /** The opponent or the host. */
  title: ReactNode
  /** "Fill-in, you play in midfield". */
  kind: ReactNode
  /** "Pitch, until 19:00". */
  place: ReactNode
  /** A `<Status>`. */
  status?: ReactNode
  off?: boolean
  /** What it waits for, where the list is about that (Home). */
  need?: string
  /** Its element must wear `className="game-row"`. */
  wrap?: (row: ReactNode) => ReactNode
  children?: ReactNode
}) {
  return (
    <li data-off={off || undefined} data-need={need}>
      {wrap(
        <>
          <CourtTile sport={sport} time={time} day={day} />
          <span className="game-row-words">
            <strong>{title}</strong>
            <span className="sr-only">{sportName}. </span>
            {kind && <span>{kind}</span>}
            {place && <span>{place}</span>}
            {status}
          </span>
        </>,
      )}
      {children}
    </li>
  )
}
