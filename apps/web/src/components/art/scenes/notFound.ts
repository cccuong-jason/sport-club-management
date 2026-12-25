import { lookUp as lookUpAct } from '../acts/lookUp'
import { still, type Picture } from '../draw'
import { GOAL_LINES, panel, people, scene, thing } from '../scene'
import { BALLS } from '../things/balls'
import { floodlight } from '../things/floodlight'
import { goal } from '../things/goal'

/** Not here: the ball is up on the floodlight. */
export const notFound = (): Picture =>
  scene(
    lookUpAct,
    [
      panel('pitch', GOAL_LINES),
      thing(goal, 196, 0.6, 172),
      thing(floodlight, 288, 0.98, 200),
      still(BALLS.football, 'translate(290 -18) scale(.9)'),
      ...people(lookUpAct, 100),
    ],
    { view: [0, -44, 364, 294] },
  )
