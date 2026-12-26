import { wave as waveAct } from '../acts/wave'
import { still, type Picture } from '../draw'
import { FLOOR, GOAL_LINES, panel, people, scene, thing } from '../scene'
import { BALLS } from '../things/balls'
import { floodlight } from '../things/floodlight'
import { goal } from '../things/goal'

/** Nothing is open here: a lit, empty pitch, and somebody waves you in to start one. */
export const noGames = (): Picture =>
  scene(waveAct, [
    panel('pitch', GOAL_LINES),
    thing(floodlight, 318, 0.78, 178),
    thing(goal, 218, 0.88, 176),
    still(BALLS.football, `translate(150 ${FLOOR - 10}) scale(.8)`),
    ...people(waveAct, 84),
  ])
