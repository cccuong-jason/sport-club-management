import { highFive as highFiveAct } from '../acts/highFive'
import { type Picture } from '../draw'
import { GOAL_LINES, panel, people, scene, thing } from '../scene'
import { goal } from '../things/goal'

/** You are in. */
export const joined = (): Picture =>
  scene(highFiveAct, [
    panel('pitch', GOAL_LINES),
    thing(goal, 268, 0.78, 174),
    ...people(highFiveAct, 166, undefined, { k: 0.84 }),
  ])
