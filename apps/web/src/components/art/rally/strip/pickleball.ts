import { keys, s } from '../../acting'
import { person } from '../../people'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'
import { still } from '../../draw'
import { PARTNER } from './people'

/* Fast hands at the kitchen line: five volleys, and the last one ends it. */

const TOUCH = [0.9, 1.2, 1.5, 1.8] as const
const ARRIVE = TOUCH[0]
const CONTACT = 2.24

const READY = s({
  lean: 26,
  tn: 44,
  kn: 70,
  tf: 16,
  kf: 58,
  sn: 24,
  en: 84,
  wn: 30,
  sf: 44,
  ef: 74,
  hd: -14,
})
/** A short punch from the elbow. */
const PUNCH = s({ sn: 56, en: 46, wn: 26, lean: 30 }, READY)
const TURN = s({
  lean: 4,
  tn: -10,
  kn: 40,
  tf: 40,
  kf: 56,
  sn: -50,
  en: 34,
  sf: 84,
  ef: 24,
  hd: -8,
})
const HIT = s({
  lean: 24,
  tn: -30,
  kn: 34,
  an: 34,
  tf: 56,
  kf: 66,
  sn: 74,
  en: 12,
  wn: 14,
  sf: -16,
  ef: 90,
  hd: -14,
})
const PAST = s({
  lean: 28,
  tn: -34,
  kn: 40,
  an: 42,
  tf: 56,
  kf: 66,
  sn: 92,
  en: 36,
  sf: -40,
  ef: 90,
  hd: -18,
})
const punch = (at: number) =>
  [
    [at - 0.12, READY],
    [at, PUNCH, 'line'],
    [at + 0.05, PUNCH],
    [at + 0.17, READY],
  ] as const

export function pickleball(): Play {
  const right = player({
    who: person('student'),
    x: 124,
    flip: true,
    held: { near: HELD.paddle },
    pose: keys(
      [0, READY],
      ...punch(TOUCH[0]),
      ...punch(TOUCH[2]),
      [CONTACT - 0.26, TURN],
      [CONTACT - 0.13, TURN],
      [CONTACT, HIT, 'line'],
      [CONTACT + HOLD, HIT],
      [CONTACT + HOLD + 0.18, PAST],
      [CONTACT + HOLD + 0.75, READY],
    ),
  })
  const left = player({
    who: PARTNER,
    x: -130,
    held: { near: HELD.paddle },
    pose: keys([0, READY], ...punch(TOUCH[1]), ...punch(TOUCH[3])),
  })
  const met = [
    right.tip(TOUCH[0], 38),
    left.tip(TOUCH[1], 38),
    right.tip(TOUCH[2], 38),
    left.tip(TOUCH[3], 38),
    right.tip(CONTACT, 38),
  ]
  const at = [...TOUCH, CONTACT]
  const ways = met
    .slice(1)
    .map((to, i) => arc(met[i]!, to, i === 3 ? 26 : 5, at[i]! + 0.03, at[i + 1]!))
  const g = ground(-74, -110)
  return {
    sport: 'pickleball',
    goes: -1,
    ball: 'pickle',
    size: 1.2,
    cam: { x: 0, on: 0.5, w: 412, h: 198 },
    wall: '--deep-pickleball',
    floor: '--court-pickleball',
    court:
      hall(-74, 0) +
      p('r-kitchen', g.area([-100, 0.4], [124, 0.4], [124, 2], [-100, 2])) +
      p(
        'r-paint',
        g.line([-3000, 0.4], [3000, 0.4]) +
          g.line([-100, 0.4], [-100, 2]) +
          g.line([124, 0.4], [124, 2]),
      ),
    layers: [
      still(post(g, 12, 0.4, 84) + net(g, 12, [0.4, 1.12], [0, 76], 8) + post(g, 12, 1.12, 82, 6)),
      left.layer,
      swoosh(right.tip, [14, 50], CONTACT - 0.12, CONTACT + 0.22),
      right.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => {
      const i = at.findIndex((t) => c <= t + 0.03)
      return { at: ways[Math.max(0, (i < 0 ? 4 : i) - 1)]!(c), turn: c * 300 }
    },
    enter: [160, 60],
    leave: [-720, -120],
  }
}
