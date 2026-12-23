import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'

/*
 * One shirt per place (ADR 0059): filled when taken, dashed when open, and one that glows: the
 * viewer's. Everybody else's shirt is blank, because who plays is only for those who joined
 * (ADR 0053). Which side a shirt stands on says nothing; the two colours only make it a team
 * photo. No server or client code: words come in as props. CSS in styles/game-card.css.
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

/** The room a side has on the narrowest card, in pixels. */
const SIDE = { width: 125, height: 100, gap: 3, largest: 62 }

/** Columns and shirt size for one side: the largest shirts that fit, from 1 to 20 a side. */
export function sideLayout(count: number): { cols: number; size: number } {
  let best = { cols: 1, size: 0 }
  for (let rows = 1; rows <= 5; rows++) {
    // Up to three stand in one row, like the photo of a small team.
    if (rows > 1 && count <= 3) break
    const cols = Math.max(1, Math.ceil(count / rows))
    const size = Math.floor(
      Math.min(SIDE.largest, SIDE.width / cols - SIDE.gap, SIDE.height / rows),
    )
    if (size > best.size) best = { cols, size }
  }
  return best
}

const TEE = 'M14 4 4 11l5 9 4-2.5V42h20V17.5l4 2.5 5-9-10-7c-2 5-16 5-18 0Z'

function Tee({ kind, you }: { kind: Shirt; you: string }) {
  return (
    <span className="shirt" data-shirt={kind}>
      <svg viewBox="0 0 46 46" aria-hidden>
        <path d={TEE} />
      </svg>
      {/* Both words are there: a join on the card turns one into the other, in CSS. */}
      {(kind === 'next' || kind === 'in') && (
        <>
          <b className="shirt-ask">?</b>
          <b className="shirt-you">{you}</b>
        </>
      )}
    </span>
  )
}

/** The two sides on a card. `label` says the numbers; `you` is "You" on the viewer's shirt. */
export function Shirts({ places, label, you }: { places: Places; label: string; you: string }) {
  const all = shirtsOf(places)
  // Taken places fill both sides in turn, so neither side looks empty.
  const sides = [all.filter((_, i) => i % 2 === 0), all.filter((_, i) => i % 2 === 1)]
  const { cols, size } = sideLayout(sides[0]!.length)
  return (
    <div
      role="img"
      aria-label={label}
      data-shirts
      className="shirts"
      style={{ '--shirt': `${size}px`, '--cols': cols } as CSSProperties}
    >
      {sides.map(
        (side, i) =>
          side.length > 0 && (
            <div key={i} className="shirts-side">
              {side.map((kind, k) => (
                <Tee key={k} kind={kind} you={you} />
              ))}
            </div>
          ),
      )}
    </div>
  )
}

/** The same shirts in one line (the hero). */
export function ShirtLine({
  places,
  label,
  you,
  className,
}: {
  places: Places
  label: string
  you: string
  className?: string
}) {
  const all = shirtsOf(places)
  return (
    <span
      role="img"
      aria-label={label}
      data-shirts
      data-many={all.length > 12 || undefined}
      className={cn('shirt-line', className)}
    >
      {all.map((kind, i) => (
        <Tee key={i} kind={kind} you={you} />
      ))}
    </span>
  )
}
