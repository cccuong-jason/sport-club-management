import { keys, s } from '../../acting'
import { person } from '../../people'
import { boards, ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'
import { still } from '../../draw'
import { RETURNER } from './people'

/* A baseline rally from side to side: a drive, a stretched return, and the winner. */

const ARRIVE = 0.9
const RETURN = 1.5
const CONTACT = 2.14
/** Half way between them. */
const NET = 20

const READY = s({
  lean: 30,
  tn: 42,
  kn: 76,
  tf: 14,
  kf: 54,
  sn: 14,
  en: 74,
  wn: 20,
  sf: 44,
  ef: 64,
  hd: -14,
})
const TURN = s({
  lean: 16,
  tn: -14,
  kn: 52,
  tf: 48,
  kf: 68,
  sn: -24,
  en: -6,
  wn: 122,
  sf: 86,
  ef: 20,
  hd: -6,
})
const DRIVE = s({
  lean: 16,
  tn: -30,
  kn: 26,
  an: 34,
  tf: 50,
  kf: 54,
  sn: -6,
  en: 62,
  wn: 14,
  sf: -30,
  ef: 70,
  hd: -8,
})
const PAST = s({
  lean: 24,
  tn: -32,
  kn: 34,
  an: 44,
  tf: 56,
  kf: 60,
  sn: 84,
  en: 34,
  wn: 0,
  sf: -44,
  ef: 80,
  hd: -14,
})
/** Far down and forward, the back leg long behind. */
const LUNGE = s({
  lean: 28,
  tn: -42,
  kn: 18,
  an: 50,
  tf: 74,
  kf: 78,
  sn: 0,
  en: 34,
  wn: 16,
  sf: -66,
  ef: 16,
  hd: -20,
})
const LUNGED = s({ sn: 86, en: 24, lean: 30, sf: -50 }, LUNGE)

export function tennis(): Play {
  const right = player({
    who: person('runner'),
    x: 186,
    flip: true,
    held: { near: HELD.round },
    pose: keys(
      [0, READY],
      [ARRIVE - 0.3, TURN],
      [ARRIVE - 0.12, TURN],
      [ARRIVE, DRIVE, 'line'],
      [ARRIVE + 0.05, DRIVE],
      [ARRIVE + 0.22, PAST],
      [RETURN, READY],
      [CONTACT - 0.26, TURN],
      [CONTACT - 0.12, TURN],
      [CONTACT, DRIVE, 'line'],
      [CONTACT + HOLD, DRIVE],
      [CONTACT + HOLD + 0.2, PAST],
      [CONTACT + HOLD + 0.8, READY],
    ),
  })
  const left = player({
    who: RETURNER,
    x: -136,
    held: { near: HELD.round },
    pose: keys(
      [0, READY],
      [ARRIVE + 0.1, READY],
      [RETURN - 0.24, TURN],
      [RETURN - 0.12, TURN],
      [RETURN, LUNGE, 'line'],
      [RETURN + 0.06, LUNGE],
      [RETURN + 0.24, LUNGED],
      [CONTACT + 0.3, READY],
    ),
  })
  const [first, back, met] = [right.tip(ARRIVE, 50), left.tip(RETURN, 50), right.tip(CONTACT, 50)]
  const out = arc(first, back, 58, ARRIVE + 0.04, RETURN)
  const home = arc(back, met, 74, RETURN + 0.04, CONTACT)
  const g = ground(-74, -130)
  return {
    sport: 'tennis',
    goes: -1,
    ball: 'tennis',
    size: 1.25,
    cam: { x: 23, on: 0.5, w: 504, h: 200 },
    wall: '--deep-badminton',
    floor: '--court-badminton',
    court:
      hall(-74, 0) +
      boards(-74, 26) +
      p('r-paint', g.line([-3000, 0.4], [3000, 0.4]) + g.line([-3000, 0.56], [3000, 0.56])),
    layers: [
      still(
        post(g, NET, 0.4, 84) + net(g, NET, [0.4, 1.14], [0, 78], 8) + post(g, NET, 1.14, 84, 6),
      ),
      swoosh(left.tip, [30, 66], RETURN - 0.11, RETURN + 0.2),
      left.layer,
      swoosh(right.tip, [30, 66], ARRIVE - 0.11, ARRIVE + 0.2),
      swoosh(right.tip, [30, 66], CONTACT - 0.11, CONTACT + 0.22),
      right.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: c < RETURN + 0.04 ? out(c) : home(c), turn: c * 240 }),
    enter: [200, 120],
    leave: [-760, -120],
  }
}
