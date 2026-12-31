import type { CSSProperties } from 'react'

/*
 * One shirt per place (ADR 0059): filled when taken, dashed when open, and one that glows: the
 * viewer's. Everybody else's shirt is blank, because who plays is only for those who joined
 * (ADR 0053). No server or client code: words come in as props. CSS in styles/game-card.css.
 */

export type Places = {
  /** Places held, the viewer's included. */
  taken: number
  /** Null when nobody said how many fit. */
  capacity: number | null
  /** `next`: an open place the viewer can take; `in`: one of the taken places is theirs. */
  mine: 'next' | 'in' | null
}

type Shirt = 'taken' | 'open' | 'next' | 'in'

/** Taken first, then the viewer's, then the open ones; nothing beyond what the numbers say. */
export function shirtsOf({ taken, capacity, mine }: Places): Shirt[] {
  const others = Math.max(0, taken - (mine === 'in' ? 1 : 0))
  const size = Math.max(capacity ?? 0, others + (mine ? 1 : 0))
  return Array.from({ length: size }, (_, i) =>
    i < others ? 'taken' : i === others && mine ? mine : 'open',
  )
}

/**
 * How many shirts stand side by side on a card's button: one row for a small game, then two, then
 * three (core allows 40 places). The rows share one height, so every button is as high.
 */
export function rowLayout(count: number): { rows: number; cols: number } {
  const rows = count <= 12 ? 1 : count <= 24 ? 2 : 3
  return { rows, cols: Math.max(1, Math.ceil(count / rows)) }
}

const TEE = 'M14 4 4 11l5 9 4-2.5V42h20V17.5l4 2.5 5-9-10-7c-2 5-16 5-18 0Z'

function Tee({ kind }: { kind: Shirt }) {
  return (
    <span className="shirt" data-shirt={kind}>
      <svg viewBox="0 0 46 46" aria-hidden>
        <path d={TEE} />
      </svg>
      {kind === 'next' && <b className="shirt-ask">?</b>}
    </span>
  )
}

/** The shirts on a card's button, decorative: the count next to the action says the numbers. */
export function ShirtRow({ places }: { places: Places }) {
  const all = shirtsOf(places)
  const { rows, cols } = rowLayout(all.length)
  return (
    <span
      aria-hidden
      data-shirts
      data-rows={rows}
      className="shirt-row"
      style={{ '--cols': cols } as CSSProperties}
    >
      {all.map((kind, i) => (
        <Tee key={i} kind={kind} />
      ))}
    </span>
  )
}
