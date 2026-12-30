import type { ReactNode } from 'react'
import type { Medal } from './Medals'
import { Medals } from './Medals'

/** The one huge number of a card, what it counts, how reliable they were, and their medals. */
export function MatchCount({
  count,
  what,
  children,
  medals,
  medalsLabel,
}: {
  count: string
  what: string
  children: ReactNode
  medals: Medal[]
  medalsLabel: string
}) {
  return (
    <section className="card-matches" aria-labelledby="matches">
      <h2 id="matches">
        <span className="big-number">{count}</span> <span>{what}</span>
      </h2>
      <p>{children}</p>
      <Medals medals={medals} label={medalsLabel} />
    </section>
  )
}
