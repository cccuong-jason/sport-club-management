import { laces as lacesAct } from '../acts/laces'
import { stretch as stretchAct } from '../acts/stretch'
import { type Picture } from '../draw'
import { FLOOR, GOAL_LINES, panel, people, scene, thing } from '../scene'
import { ballbag } from '../things/ballbag'
import { goal } from '../things/goal'

/** A team with nothing on: warm, and nobody to play. */
export const teamIdle = (): Picture =>
  scene(stretchAct, [
    panel('tennis', GOAL_LINES),
    thing(goal, 186, 0.84, 174),
    thing(ballbag, 306, 0.78, 206),
    ...people(stretchAct, 92, ['veteran']),
    ...people(lacesAct, 206, ['winger'], { y: FLOOR + 8 }),
  ])
