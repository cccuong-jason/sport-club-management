import { signal as signalAct } from '../acts/signal'
import { type Picture } from '../draw'
import { FLOOR, panel, people, scene, thing } from '../scene'
import { motorbike } from '../things/motorbike'
import { stool } from '../things/stool'

/** No connection: one more metre and it will work. */
export const offline = (): Picture =>
  scene(
    signalAct,
    [
      panel('ink'),
      thing(motorbike, 270, 0.72),
      thing(stool, 122, 1.05),
      ...people(signalAct, 122, undefined, { y: FLOOR - 45, k: 0.74 }),
    ],
    { view: [0, -20, 364, 270] },
  )
