import { phone as phoneAct } from '../acts/phone'
import { type Picture } from '../draw'
import { GOAL_LINES, panel, people, scene, thing } from '../scene'
import { board } from '../things/board'
import { cones } from '../things/cones'

/** Opening a game: the board, the cones, a ball under the arm. */
export const opening = (): Picture =>
  scene(phoneAct, [
    panel('pitch', GOAL_LINES),
    thing(board, 240, 1.06),
    thing(cones, 304, 0.6, 212),
    ...people(phoneAct, 112),
  ])
