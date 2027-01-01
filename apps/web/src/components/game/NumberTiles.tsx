import type { ReactNode } from 'react'

export type NumberTile = {
  value: number | string
  /** After the number: "games", "sports", "waiting for you". */
  label: string
  /** What waits for the viewer, and only when something does. */
  waiting?: boolean
  /** Makes the tile a link, with `className="number-press"`. */
  press?: (words: ReactNode) => ReactNode
}

/** Two or three counts in a row, each a number and one or two words. */
export function NumberTiles({ label, tiles }: { label: string; tiles: readonly NumberTile[] }) {
  return (
    <ul aria-label={label} className="number-tiles">
      {tiles.map(({ value, label: words, waiting, press = (w) => w }) => (
        <li key={words} data-tone={waiting ? 'attention' : undefined}>
          {press(
            <>
              <b>{value}</b> {words}
            </>,
          )}
        </li>
      ))}
    </ul>
  )
}
