import { shelter as shelterAct } from '../acts/shelter'
import { still, type Picture } from '../draw'
import { GOAL_LINES, panel, people, rain as falling, scene, thing } from '../scene'
import { BALLS } from '../things/balls'
import { goal } from '../things/goal'

/** Rained off: a bag makes an umbrella. */
export const rain = (): Picture =>
  scene(shelterAct, [
    panel('ink', GOAL_LINES),
    thing(goal, 252, 0.84, 176),
    still(
      '<path class="f-sky" opacity=".45" d="M196 214L216 206H282L304 212L286 220H214ZM52 224L64 218H104L116 222L104 228H66Z"/>',
    ),
    still(BALLS.football, 'translate(252 206) scale(.8)'),
    ...falling(14),
    ...people(shelterAct, 122),
  ])
