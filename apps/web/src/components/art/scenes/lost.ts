import { handUp as handUpAct } from '../acts/handUp'
import { type Picture } from '../draw'
import { GOAL_LINES, panel, people, scene, thing } from '../scene'
import { scoreboard } from '../things/scoreboard'

/** Lost: the other side helps you up. */
export const lost = (): Picture =>
  scene(handUpAct, [
    panel('volleyball', GOAL_LINES),
    thing(scoreboard, 292, 0.66, 174),
    ...people(handUpAct, 146),
  ])
