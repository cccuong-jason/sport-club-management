import { perform } from './acts'
import type { Picture } from './draw'
import { inAction } from './in-action'
import { portrait } from './portrait'
import { SCENES } from './scenes'
import type { Shown } from './shown'

/** The picture itself. Holds everything that can be drawn: for the server, never for a client file. */
export function pictureOf(s: Shown): Picture {
  if ('scene' in s) return SCENES[s.scene]()
  if ('act' in s) return perform(s.act, s.who)
  if ('sport' in s) return inAction(s.sport, s.who)
  return portrait(s.stands)
}
