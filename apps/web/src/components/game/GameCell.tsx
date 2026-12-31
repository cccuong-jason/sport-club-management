import type { ReactNode } from 'react'
import { SportBall } from '@/components/sport-art/SportArt'
import { wholeName } from '@/lib/venue-name'

/** What a cell says by its colour; the same is always in its `say`. */
export type CellTone = 'plain' | 'next' | 'waiting' | 'past'

export type CellGame = {
  sport: string | null
  /** "19:30", or "All day". */
  time: string
  /** Seen on a wide screen only. */
  place?: string | null
  /** "2 games": the first ball and hour stand for them all. */
  count?: string
  cancelled?: boolean
}

/**
 * A cell of the week or the month: with a game its ball and hour, on a wide screen the pitch too; without one
 * an empty tile. `day` is the number in a month's cell. `press` wraps the cell in a link or a button with the
 * class it is given; without it the cell cannot be pressed. CSS in styles/game-parts.css.
 */
export function GameCell({
  game,
  tone = 'plain',
  day,
  today = false,
  outside = false,
  chosen = false,
  say,
  press,
}: {
  game?: CellGame | null
  tone?: CellTone
  day?: number
  today?: boolean
  /** A day of the month before or after. */
  outside?: boolean
  /** Its panel is open: a ring, so the colour still says how the day stands. */
  chosen?: boolean
  /** The whole cell in words, for screen readers; empty for a cell that has nothing to say. */
  say?: string
  press?: (p: { className: string; children: ReactNode }) => ReactNode
}) {
  const body = (
    <>
      {say && <span className="sr-only">{say}</span>}
      {day !== undefined && (
        <b className="game-cell-day" aria-hidden>
          {day}
        </b>
      )}
      {game && (
        <span className="game-cell-game" aria-hidden data-off={game.cancelled || undefined}>
          <SportBall sport={game.sport} size={42} />
          <span>
            <strong>{game.time}</strong>
            {game.count ? (
              <small>{game.count}</small>
            ) : (
              game.place && <em>{wholeName(game.place)}</em>
            )}
          </span>
        </span>
      )}
    </>
  )
  return (
    <div
      className="game-cell"
      data-game={game ? tone : undefined}
      data-month={day === undefined ? undefined : ''}
      data-today={today || undefined}
      data-outside={outside || undefined}
      data-chosen={chosen || undefined}
    >
      {press ? (
        press({ className: 'game-cell-in', children: body })
      ) : (
        <div className="game-cell-in">{body}</div>
      )}
    </div>
  )
}
