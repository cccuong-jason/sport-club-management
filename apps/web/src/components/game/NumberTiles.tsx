export type NumberTile = {
  value: number | string
  /** After the number: "games", "sports", "waiting for you". */
  label: string
  /** What waits for the viewer, and only when something does. */
  waiting?: boolean
}

/** Two or three counts in a row, each a number and one or two words. */
export function NumberTiles({ label, tiles }: { label: string; tiles: readonly NumberTile[] }) {
  return (
    <ul aria-label={label} className="number-tiles">
      {tiles.map((t) => (
        <li key={t.label} data-tone={t.waiting ? 'attention' : undefined}>
          <b>{t.value}</b> {t.label}
        </li>
      ))}
    </ul>
  )
}
