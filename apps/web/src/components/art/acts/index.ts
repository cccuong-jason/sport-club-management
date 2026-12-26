import { type PersonId } from '../people'
import { enact, type Act } from '../acting'
import type { Picture } from '../draw'
import { laces } from './laces'
import { stretch } from './stretch'
import { lunge } from './lunge'
import { save } from './save'
import { tackle } from './tackle'
import { header } from './header'
import { spike } from './spike'
import { dink } from './dink'
import { serve } from './serve'
import { drink } from './drink'
import { time } from './time'
import { wave } from './wave'
import { whistle } from './whistle'
import { phone } from './phone'
import { late } from './late'
import { push } from './push'
import { run } from './run'
import { shoot } from './shoot'
import { jump } from './jump'
import { sit } from './sit'
import { lookUp } from './lookUp'
import { signal } from './signal'
import { signalLow } from './signalLow'
import { shelter } from './shelter'
import { highFive } from './highFive'
import { cheer } from './cheer'
import { carry } from './carry'
import { tea } from './tea'
import { handUp } from './handUp'

/* Every act, for the server, the gallery and the tests. A page in the browser loads its own alone (moves.ts). */

export const ACTS = {
  laces,
  stretch,
  lunge,
  save,
  tackle,
  header,
  spike,
  dink,
  serve,
  drink,
  time,
  wave,
  whistle,
  phone,
  late,
  push,
  run,
  shoot,
  jump,
  sit,
  lookUp,
  signal,
  signalLow,
  shelter,
  highFive,
  cheer,
  carry,
  tea,
  handUp,
} satisfies Record<string, Act>
export type ActId = keyof typeof ACTS

/** An act by its usual people, or by others. */
export function perform(id: ActId, who?: readonly PersonId[]): Picture {
  return enact(ACTS[id], who)
}
