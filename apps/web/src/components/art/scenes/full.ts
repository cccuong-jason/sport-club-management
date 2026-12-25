import { sit as sitAct } from '../acts/sit'
import { type Picture } from '../draw'
import { FLOOR, GOAL_LINES, panel, people, scene, thing } from '../scene'
import { bench } from '../things/bench'

/** No room left on the bench. */
export const full = (): Picture =>
  scene(sitAct, [
    panel('pitch', GOAL_LINES),
    thing(bench, 184, 1.24, FLOOR + 2),
    ...people(sitAct, 74, ['striker'], { after: 1.9 }),
    ...people(sitAct, 142, ['winger'], { after: 0.9 }),
    ...people(sitAct, 210, ['back'], { after: 2.4 }),
    ...people(sitAct, 278, ['setter'], { after: 1.4 }),
  ])
