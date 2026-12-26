import { sit as sitAct } from '../acts/sit'
import { still, type Picture } from '../draw'
import { FLOOR, GOAL_LINES, panel, people, scene, thing } from '../scene'
import { BALLS } from '../things/balls'
import { bag } from '../things/bag'
import { bench as seat } from '../things/bench'

/** Nothing on: one on the bench, ready, with room beside them. */
export const bench = (): Picture =>
  scene(sitAct, [
    panel('pitch', GOAL_LINES),
    thing(seat, 184, 1.1, FLOOR + 2),
    thing(bag, 268, 0.6, FLOOR + 6),
    ...people(sitAct, 126, ['striker']),
    still(BALLS.football, `translate(206 ${FLOOR + 6}) scale(.8)`),
  ])
