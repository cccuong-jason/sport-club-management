import { Art } from '@/components/art/Art'
import { figureOf } from '@/components/art/figures'
import type { Move } from './moves'
import { Player } from './Player'

/**
 * The viewer themselves: the figure they chose (ADR 0065), or the neutral one in the kit with their
 * own name on the chest (ADR 0064). Only on pages nobody else sees.
 */
export function OwnFigure({
  sport,
  name,
  figure,
  move = 'stand',
  className,
}: {
  sport: string | null
  name?: string
  /** What they chose, `figure` of their preferences; never anything else about them. */
  figure: number | null | undefined
  move?: Move
  className?: string
}) {
  const who = figureOf(figure)
  if (!who) return <Player sport={sport} name={name} move={move} worn className={className} />
  return move === 'play' ? (
    <Art sport={sport} who={who} className={className} />
  ) : (
    <Art stands={who} still className={className} />
  )
}
