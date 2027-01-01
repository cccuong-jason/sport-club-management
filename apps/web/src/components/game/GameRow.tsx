import type { ReactNode } from 'react'
import { SportBall } from '@/components/sport-art/SportArt'
import { wholeName } from '@/lib/venue-name'

/**
 * One game in a list: its ball, the hour with the date, the pitch, and on the right how many places are
 * left with the distance, or one button. Put rows in a `<ul className="game-list">`. `press` makes the whole
 * row one target: it gets the words and wraps them in a link or a button with `className="game-press"`; a
 * button in `action` stays its own target on top. In a wide list the date goes under the hour and the title
 * shows; a narrow one keeps to two lines. CSS in styles/game-parts.css.
 */
export function GameRow({
  sport,
  sportName,
  time,
  date,
  title,
  place,
  note,
  distance,
  left,
  action,
  waiting,
  off = false,
  press = (words) => words,
  ...rest
}: {
  sport: string | null
  /** For screen readers; a reader who sees has the ball. */
  sportName: string
  /** Empty for something without an hour: the date is then the large word. */
  time: string
  /** "Saturday 02/01". */
  date: string
  /** The game's own words: seen in a wide list, always heard. */
  title?: string
  place?: ReactNode
  /** A line under the pitch: "Held until 20:48". */
  note?: ReactNode
  /** A `<Distance>`: it knows by itself when there is none. */
  distance?: ReactNode
  /** "7 places left". Never beside "5/12". */
  left?: ReactNode
  /** One small button, instead of `left` and `distance`. */
  action?: ReactNode
  /** The row waits for the viewer: yellow, and these words for screen readers. */
  waiting?: string
  /** Over or called off. */
  off?: boolean
  press?: (words: ReactNode) => ReactNode
  [data: `data-${string}`]: string | boolean | undefined
}) {
  return (
    <li
      {...rest}
      className="game-item"
      data-tone={waiting ? 'attention' : undefined}
      data-off={off || undefined}
    >
      <span className="game-item-ball">
        <SportBall sport={sport} size={50} />
      </span>
      <span className="game-item-when">
        {press(
          <>
            <b>{time || date}</b>
            {time && ' '}
            {time && <span>{date}</span>}
            <span className="sr-only">
              {`, ${[sportName, title, waiting].filter(Boolean).join(', ')}`}
            </span>
          </>,
        )}
      </span>
      {title && (
        <span className="game-item-title" aria-hidden>
          {title}
        </span>
      )}
      {place && (
        <span className="game-item-place">
          {typeof place === 'string' ? wholeName(place) : place}
        </span>
      )}
      {!action && distance && <span className="game-item-far">{distance}</span>}
      {note && <span className="game-item-note">{note}</span>}
      {action ? (
        <span className="game-item-action">{action}</span>
      ) : (
        left && <b className="game-item-left">{left}</b>
      )}
    </li>
  )
}
