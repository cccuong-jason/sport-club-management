import { Drawn, PERSON_VIEW } from './Drawn'
import { still, type Picture } from './draw'
import { seedOf } from './pick'
import { bag } from './things/bag'
import { BALLS, type Ball } from './things/balls'
import { ballbag } from './things/ballbag'
import { bottle } from './things/bottle'
import { cones } from './things/cones'
import { goal } from './things/goal'
import { HELD, type HeldThing } from './things/held'
import { hoop } from './things/hoop'

const BALL: Partial<Record<string, Ball>> = {
  basketball: 'basketball',
  volleyball: 'volleyball',
  badminton: 'shuttle',
  pickleball: 'pickle',
  tennis: 'tennis',
  table_tennis: 'small',
}
const at = (it: { m: string }, x: number, y: number, k: number) =>
  still(it.m, `translate(${x} ${y}) scale(${k})`)

const HELD_FOR: Partial<Record<string, HeldThing>> = {
  badminton: 'racket',
  pickleball: 'paddle',
  tennis: 'round',
  table_tennis: 'bat',
}
/** Two of what this sport is played with, crossed, heads up. */
const pair = (held: HeldThing, x: number, k: number) => [
  still(HELD[held], `translate(${x + 14} 0) rotate(157) scale(${k})`),
  still(HELD[held], `translate(${x - 14} 0) rotate(-157) scale(${k})`),
]

/** Nothing left to take: the sport's own goal, hoop or rackets, set and waiting. */
function ready(sport: string): Picture['layers'] {
  const ball = still(BALLS[BALL[sport] ?? 'football'], 'translate(78 -16) scale(1.2)')
  const held = HELD_FOR[sport]
  if (held) return [...pair(held, -14, held === 'racket' || held === 'round' ? 1.6 : 2), ball]
  if (sport === 'basketball') return [at(hoop, 0, 0, 1.15), ball]
  if (sport === 'volleyball') return [at(ballbag, -10, 0, 1.25), ball]
  return [at(goal, -8, 0, 0.92), ball]
}
/** Called off: everything is packed. The bag of balls is not for sports with a racket. */
const packed = (id: string, sport: string): Picture['layers'] =>
  HELD_FOR[sport] || seedOf(id) % 2
    ? [at(bag, -16, 0, 1.15), at(bottle, 78, 0, 0.85)]
    : [at(ballbag, -20, 0, 1.2), at(cones, 74, 0, 0.6)]

/**
 * What stands on a game's court when no place is free (ADR 0065): a thing, never a person, who could
 * be taken for somebody in the game. Always the same one for the same game.
 */
export function CourtThing({
  id,
  sport,
  cancelled = false,
}: {
  /** The game's own id. */
  id: string
  sport: string
  cancelled?: boolean
}) {
  const layers = cancelled ? packed(id, sport) : ready(sport)
  return (
    <Drawn one pic={{ view: PERSON_VIEW, seconds: 1, poster: 0, layers }} className="court-thing" />
  )
}
