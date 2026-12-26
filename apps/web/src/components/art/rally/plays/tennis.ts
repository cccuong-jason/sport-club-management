import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { boards, ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'

const ARRIVE = 0.95
const TOSS_AT = 1.36
const CONTACT = 2.02

const CATCH = s({
  lean: 6,
  tn: -10,
  kn: 10,
  tf: 16,
  kf: 14,
  sn: -10,
  en: 40,
  wn: 20,
  sf: 62,
  ef: 24,
  hd: -2,
})
const LOW = s({
  lean: 14,
  tn: 2,
  kn: 22,
  tf: 24,
  kf: 30,
  sn: -24,
  en: 24,
  wn: 10,
  sf: 40,
  ef: 10,
  hd: 6,
})
/** The bow: one arm still up after the toss, the racket dropped behind the back. */
const TOSS = s({
  lean: -14,
  tn: 10,
  kn: 36,
  tf: 22,
  kf: 44,
  sn: 222,
  en: 84,
  sf: 168,
  ef: 6,
  hd: -28,
})
const SERVE = s({
  lean: 14,
  tn: -14,
  kn: 14,
  tf: 10,
  kf: 30,
  an: 44,
  af: 34,
  h: 20,
  sn: 166,
  en: 6,
  sf: 40,
  ef: 100,
  hd: -28,
})
const SERVED = s({
  lean: 34,
  tn: -30,
  kn: 40,
  an: 30,
  tf: 24,
  kf: 26,
  sn: 34,
  en: 14,
  sf: -10,
  ef: 84,
  hd: -16,
})

export function tennis(): Play {
  const a = player({
    who: person('runner'),
    x: 26,
    flip: true,
    held: { near: HELD.round },
    pose: keys(
      [0, STAND],
      [ARRIVE - 0.05, CATCH],
      [ARRIVE + 0.18, LOW],
      [TOSS_AT, s({ sf: 150, ef: 6, sn: -60, en: 40, lean: 0, hd: -16 }, TOSS)],
      [1.74, TOSS],
      [CONTACT - 0.15, TOSS],
      [CONTACT, SERVE, 'line'],
      [CONTACT + HOLD, SERVE],
      [CONTACT + HOLD + 0.2, SERVED],
      [CONTACT + HOLD + 0.8, STAND],
    ),
  })
  const inHand = (c: number) => a.joints(c, (j) => [j.handFar[0] + 5, j.handFar[1] - 10])
  const met = a.tip(CONTACT, 50)
  const toss = arc(inHand(TOSS_AT), met, 26, TOSS_AT, CONTACT)
  const g = ground(-108, -60)
  return {
    sport: 'tennis',
    goes: -1,
    ball: 'tennis',
    size: 1.25,
    wide: { at: [10, -246], on: [0.58, 0.5], w: 230, h: 176, from: 228 },
    tall: { at: [0, -153], on: [0.5, 0.53], w: 250, h: 390 },
    rise: [
      [1.02, 76],
      [1.36, 10],
      [CONTACT - 0.15, 10],
      [CONTACT, 0],
      [CONTACT + HOLD, 0],
      [CONTACT + 0.45, 84],
    ],
    wall: '--deep-badminton',
    floor: '--court-badminton',
    court:
      hall(-108, 0) +
      boards(-108, 30) +
      p(
        'r-paint',
        g.line([-900, 0.45], [900, 0.45]) +
          g.line([90, 0.45], [90, 2]) +
          g.line([-900, 0.6], [900, 0.6]),
      ) +
      net(g, -330, [0.4, 1.6], [0, 84], 8) +
      post(g, -330, 0.4, 88),
    layers: [swoosh(a.tip, [30, 66], CONTACT - 0.13, CONTACT + 0.24), a.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: c < TOSS_AT ? inHand(c) : toss(c), turn: c * 120 }),
    enter: [180, 240],
    leave: [-760, 200],
  }
}
