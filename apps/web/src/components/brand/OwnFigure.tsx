import { cn } from '@/lib/utils'
import type { Move } from './moves'
import { Player } from './Player'

/**
 * The viewer themselves (ADR 0064): somebody in the kit, with their own name on the chest. Only on
 * pages nobody else sees. Its own small component, so another drawing can take its place.
 */
export function OwnFigure({
  sport,
  name,
  move = 'stand',
  className,
}: {
  sport: string | null
  name: string
  move?: Move
  className?: string
}) {
  return <Player sport={sport} name={name} move={move} worn className={cn(className)} />
}
