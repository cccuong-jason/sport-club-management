import { phone as phoneAct } from '../acts/phone'
import { sit as sitAct } from '../acts/sit'
import { type Picture } from '../draw'
import { FLOOR, NET_LINES, panel, people, scene, thing } from '../scene'
import { bag } from '../things/bag'
import { bench } from '../things/bench'

/** The organiser goes through the list, the player waits on the bench. */
export const approval = (): Picture =>
  scene(phoneAct, [
    panel('pickleball', NET_LINES),
    thing(bench, 236, 0.72),
    ...people(sitAct, 214, ['student'], { y: FLOOR }),
    thing(bag, 300, 0.52),
    ...people(phoneAct, 92),
  ])
