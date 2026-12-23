import type { ReactNode } from 'react'

/** How full a game is, on its button. `mine`: the viewer's place is one of the taken ones. */
export type GameCount = {
  taken: number
  /** Null when nobody said how many fit; the button then shows no count. */
  capacity: number | null
  mine?: boolean
  /** "people", "teams". */
  unit: string
}

/**
 * What a card's button shows: the action, "3/4 people", and a segment per place. Put it in a
 * `.game-action` button or link, or in a `<p className="game-action">` where nothing can be
 * pressed (a full game, a preview).
 */
export function GameAction({ children, count }: { children: ReactNode; count?: GameCount }) {
  const { taken = 0, capacity = null, mine = false, unit = '' } = count ?? {}
  return (
    <>
      <span className="game-action-words">
        <span className="min-w-0 truncate">{children}</span>
        {capacity !== null && (
          <span className="shrink-0">
            <strong>
              {taken}/{capacity}
            </strong>{' '}
            <small>{unit}</small>
          </span>
        )}
      </span>
      {capacity !== null && (
        <span className="game-action-bar" aria-hidden data-many={capacity > 20 || undefined}>
          {Array.from({ length: capacity }, (_, i) => (
            <i
              key={i}
              data-place={i >= taken ? undefined : mine && i === taken - 1 ? 'in' : 'taken'}
            />
          ))}
        </span>
      )}
    </>
  )
}
