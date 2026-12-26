import { carry as carryAct } from '../acts/carry'
import { type Picture } from '../draw'
import { NET_LINES, panel, people, scene, thing } from '../scene'
import { floodlight } from '../things/floodlight'

/** Called off: the net goes home. */
export const cancelled = (): Picture =>
  scene(carryAct, [
    panel('ink', NET_LINES),
    thing(floodlight, 316, 0.72, 176),
    ...people(carryAct, 178, undefined, { k: 0.84 }),
  ])
