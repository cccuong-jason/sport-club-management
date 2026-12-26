import type { Play } from './play'
import { badminton } from './plays/badminton'
import { basketball } from './plays/basketball'
import { football } from './plays/football'
import { futsal } from './plays/futsal'
import { pickleball } from './plays/pickleball'
import { tableTennis } from './plays/tableTennis'
import { tennis } from './plays/tennis'
import { volleyball } from './plays/volleyball'

/**
 * Every sport of the app, in the order the ball takes. Those on the left and those on the right take
 * turns, so whoever gets the ball stands where it comes to; two courts of one colour never meet.
 */
const RALLY: readonly (() => Play)[] = [
  football,
  volleyball,
  futsal,
  tennis,
  basketball,
  badminton,
  tableTennis,
  pickleball,
]
export const PLAYS = RALLY.length

const made = new Map<number, Play>()
/** A play is worked out once, when its turn is near. */
export function playAt(turn: number): Play {
  const i = ((turn % PLAYS) + PLAYS) % PLAYS
  let play = made.get(i)
  if (!play) made.set(i, (play = RALLY[i]!()))
  return play
}
