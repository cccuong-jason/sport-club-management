import { whistle as whistleAct } from '../acts/whistle'
import { type Picture } from '../draw'
import { GOAL_LINES, panel, people, scene, thing } from '../scene'
import { cones } from '../things/cones'

/** Something broke: the referee stops play. */
export const error = (): Picture =>
  scene(whistleAct, [
    panel('pickleball', GOAL_LINES),
    thing(cones, 270, 0.9),
    ...people(whistleAct, 128),
  ])
