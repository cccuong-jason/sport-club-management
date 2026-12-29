import type { Play, Shape } from './play'
import { badminton } from './plays/badminton'
import { basketball } from './plays/basketball'
import { football } from './plays/football'
import { futsal } from './plays/futsal'
import { pickleball } from './plays/pickleball'
import { tableTennis } from './plays/tableTennis'
import { tennis } from './plays/tennis'
import { volleyball } from './plays/volleyball'
import { badminton as lowBadminton } from './strip/badminton'
import { basketball as lowBasketball } from './strip/basketball'
import { football as lowFootball } from './strip/football'
import { futsal as lowFutsal } from './strip/futsal'
import { pickleball as lowPickleball } from './strip/pickleball'
import { tableTennis as lowTableTennis } from './strip/tableTennis'
import { tennis as lowTennis } from './strip/tennis'
import { volleyball as lowVolleyball } from './strip/volleyball'

/**
 * Every sport of the app, in the order the ball takes. Those on the left and those on the right take
 * turns, so whoever gets the ball stands where it comes to; two courts of one colour never meet.
 * A phone's strip has moments of its own, wide and low; the order is the same.
 */
const RALLY: Record<Shape, readonly (() => Play)[]> = {
  panel: [football, volleyball, futsal, tennis, basketball, badminton, tableTennis, pickleball],
  strip: [
    lowFootball,
    lowVolleyball,
    lowFutsal,
    lowTennis,
    lowBasketball,
    lowBadminton,
    lowTableTennis,
    lowPickleball,
  ],
}
export const PLAYS = RALLY.panel.length

const made = { panel: new Map<number, Play>(), strip: new Map<number, Play>() }
/** A play is worked out once, when its turn is near. */
export function playAt(turn: number, shape: Shape = 'panel'): Play {
  const i = ((turn % PLAYS) + PLAYS) % PLAYS
  let play = made[shape].get(i)
  if (!play) made[shape].set(i, (play = RALLY[shape][i]!()))
  return play
}
