import { whistle } from './whistle'
import { boots } from './boots'
import { bottle } from './bottle'
import { bag } from './bag'
import { ballbag } from './ballbag'
import { net } from './net'
import { goal } from './goal'
import { hoop } from './hoop'
import { scoreboard } from './scoreboard'
import { cones } from './cones'
import { helmet } from './helmet'
import { floodlight } from './floodlight'
import { bench } from './bench'
import { stool } from './stool'
import { tea } from './tea'
import { rackets } from './rackets'
import { motorbike } from './motorbike'
import { board } from './board'
import { roof } from './roof'
import { shower } from './shower'
import { bibs } from './bibs'

/** What can stand alone and tell a small story; on y = 0. `w` is how much room it takes, `m` its markup. */
export const THINGS = {
  whistle,
  boots,
  bottle,
  bag,
  ballbag,
  net,
  goal,
  hoop,
  scoreboard,
  cones,
  helmet,
  floodlight,
  bench,
  stool,
  tea,
  rackets,
  motorbike,
  board,
  roof,
  shower,
  bibs,
}
export type Thing = keyof typeof THINGS
