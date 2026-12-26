import type { ReactNode } from 'react'
import { ShirtRow, type Places } from './Shirts'

/** How full a game is, on its button. */
export type GameCount = Places & {
  /** "players", "teams". */
  unit: string
  /** The viewer's `next` place is already kept for them (an offer), so it is counted. */
  kept?: boolean
}

/**
 * What a card's button shows: a shirt per place, then the action and "3/4 players" under them, so
 * how full the game is and what to do about it are one thing. `note` is a second line under the
 * action (how long is left). Put it in a `.game-action` button or link, or in a
 * `<p className="game-action">` where nothing can be pressed (a full game, a preview).
 */
export function GameAction({
  children,
  count,
  note,
}: {
  children: ReactNode
  /** Left out where the shirts stand elsewhere on the page. */
  count?: GameCount | null
  note?: ReactNode
}) {
  const taken = count ? count.taken + (count.kept ? 1 : 0) : 0
  return (
    <>
      {count && <ShirtRow places={count} />}
      <span className="game-action-words">
        <span className="min-w-0">
          <span className="block truncate">{children}</span>
          {note && <small className="block truncate">{note}</small>}
        </span>
        {count && (count.capacity !== null || taken > 0) && (
          <span className="shrink-0">
            <strong>{count.capacity === null ? taken : `${taken}/${count.capacity}`}</strong>{' '}
            <small>{count.unit}</small>
          </span>
        )}
      </span>
    </>
  )
}
