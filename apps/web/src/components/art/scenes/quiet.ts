import { tea as teaAct } from '../acts/tea'
import { type Picture } from '../draw'
import { panel, people, scene, thing } from '../scene'
import { floodlight } from '../things/floodlight'

/** Nothing new: two friends, two stools, iced tea. */
export const quiet = (): Picture =>
  scene(teaAct, [
    panel('badminton'),
    thing(floodlight, 52, 0.66, 174),
    ...people(teaAct, 188, undefined, { k: 0.86 }),
  ])
