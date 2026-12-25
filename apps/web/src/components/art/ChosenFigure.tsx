import { Drawn } from './Drawn'
import { figureOf } from './figures'
import { portrait } from './portrait'

/** A chosen figure standing, small enough for a client chunk. */
export function ChosenFigure({ figure }: { figure: number }) {
  const who = figureOf(figure)
  return who && <Drawn one pic={portrait(who)} />
}
