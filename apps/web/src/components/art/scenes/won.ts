import { jump as jumpAct } from '../acts/jump'
import { shoot as shootAct } from '../acts/shoot'
import { type Picture } from '../draw'
import { NET_LINES, panel, people, scene, thing } from '../scene'
import { hoop } from '../things/hoop'

/** Won: the last shot drops, a team mate is already in the air. */
export const won = (): Picture =>
  scene(
    shootAct,
    [
      panel('basketball', NET_LINES),
      thing(hoop, 316, 0.85, 186),
      ...people(jumpAct, 76, undefined, { k: 0.7, after: 0.05 }),
      ...people(shootAct, 162),
    ],
    { poster: 1.22 },
  )
