import { CROUCH, keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'

const ARRIVE = 0.95
const CONTACT = 1.68

const BACK = s({
  lean: -4,
  tn: -22,
  kn: 20,
  tf: 26,
  kf: 24,
  sn: -40,
  en: 96,
  wn: 0,
  sf: 120,
  ef: 20,
  hd: -22,
})
const COCKED = s({
  lean: -20,
  tn: -34,
  kn: 88,
  an: 60,
  tf: 14,
  kf: 60,
  af: 50,
  h: 56,
  sn: 214,
  en: 92,
  sf: 140,
  ef: 8,
  hd: -20,
})
const SMASH = s({
  lean: 10,
  tn: 6,
  kn: 40,
  an: 50,
  tf: 30,
  kf: 58,
  af: 40,
  h: 64,
  sn: 166,
  en: 8,
  sf: 44,
  ef: 96,
  hd: -16,
})
const DOWN = s({
  lean: 30,
  tn: 26,
  kn: 30,
  an: 20,
  tf: 4,
  kf: 44,
  af: 40,
  h: 34,
  sn: 58,
  en: 18,
  sf: -18,
  ef: 74,
  hd: -14,
})

export function badminton(): Play {
  const a = player({
    who: person('smasher'),
    x: 34,
    flip: true,
    held: { near: HELD.racket },
    pose: keys(
      [0, STAND],
      [0.8, BACK],
      [1.12, s({ sf: 110, sn: -30, en: 90 }, CROUCH)],
      [1.44, COCKED],
      [CONTACT - 0.12, COCKED],
      [CONTACT, SMASH, 'line'],
      [CONTACT + HOLD, SMASH],
      [CONTACT + HOLD + 0.18, DOWN],
      [CONTACT + HOLD + 0.6, s({ h: 0 }, CROUCH)],
    ),
  })
  const met = a.tip(CONTACT, 62)
  const high = [met[0] - 42, met[1] + 96] as const
  const g = ground(-108, -40)
  return {
    sport: 'badminton',
    goes: -1,
    ball: 'shuttle',
    size: 1.15,
    wide: { at: [4, -278], on: [0.58, 0.5], w: 230, h: 176, from: 239 },
    tall: { at: [-14, -176], on: [0.5, 0.54], w: 262, h: 410 },
    rise: [
      [0.8, 86],
      [1.16, 66],
      [1.5, 6],
      [CONTACT, 0],
      [CONTACT + HOLD, 0],
      [CONTACT + 0.5, 80],
    ],
    wall: '--court-tennis',
    floor: '--court-tennis',
    court:
      hall(-108, 10) +
      p(
        'r-paint',
        g.line([-900, 0.5], [900, 0.5]) +
          g.line([-900, 0.58], [900, 0.58]) +
          g.line([170, 0.5], [170, 2]) +
          g.line([-120, 0.5], [-120, 2]),
      ) +
      net(g, -250, [0.45, 1.8], [96, 186], 7) +
      post(g, -250, 0.45, 188),
    layers: [swoosh(a.tip, [40, 78], CONTACT - 0.11, CONTACT + 0.22), a.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: arc(high, met, 26, ARRIVE, CONTACT)(c), turn: 40 + 40 * (c - ARRIVE) }),
    enter: [60, -200],
    leave: [-820, 260],
  }
}
