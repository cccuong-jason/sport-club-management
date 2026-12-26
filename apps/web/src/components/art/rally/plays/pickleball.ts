import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'

const ARRIVE = 0.95
const CONTACT = 1.7

const READY = s({
  lean: 20,
  tn: 34,
  kn: 54,
  tf: 14,
  kf: 44,
  sn: 16,
  en: 92,
  wn: 20,
  sf: 40,
  ef: 80,
  hd: -10,
})
const TURN = s({
  lean: 2,
  tn: -12,
  kn: 34,
  tf: 30,
  kf: 44,
  sn: -72,
  en: 34,
  wn: 0,
  sf: 84,
  ef: 24,
  hd: -6,
})
const HIT = s({
  lean: 22,
  tn: -26,
  kn: 34,
  an: 30,
  tf: 48,
  kf: 60,
  sn: 78,
  en: 10,
  wn: 16,
  sf: -12,
  ef: 90,
  hd: -14,
})
const PAST = s({
  lean: 26,
  tn: -32,
  kn: 40,
  an: 40,
  tf: 50,
  kf: 60,
  sn: 138,
  en: 50,
  wn: 0,
  sf: -40,
  ef: 90,
  hd: -18,
})

export function pickleball(): Play {
  const a = player({
    who: person('student'),
    x: 40,
    flip: true,
    held: { near: HELD.paddle },
    pose: keys(
      [0, READY],
      [0.7, READY],
      [1.46, TURN],
      [CONTACT - 0.14, TURN],
      [CONTACT, HIT, 'line'],
      [CONTACT + HOLD, HIT],
      [CONTACT + HOLD + 0.18, PAST],
      [CONTACT + HOLD + 0.75, s({}, STAND)],
    ),
  })
  const met = a.tip(CONTACT, 38)
  const high = [met[0] - 30, met[1] - 26] as const
  const g = ground(-104, -20)
  return {
    sport: 'pickleball',
    goes: -1,
    ball: 'pickle',
    size: 1.3,
    wide: { at: [10, -122], on: [0.6, 0.52], w: 220, h: 148 },
    tall: { at: [-4, -98], on: [0.48, 0.54], w: 236, h: 300 },
    wall: '--deep-pickleball',
    floor: '--court-pickleball',
    court:
      hall(-104, 0) +
      p('r-kitchen', g.area([-190, 0.5], [-20, 0.5], [-20, 2], [-190, 2])) +
      p(
        'r-paint',
        g.line([-900, 0.5], [900, 0.5]) +
          g.line([-20, 0.5], [-20, 2]) +
          g.line([-20, 0.8], [900, 0.8]),
      ) +
      net(g, -190, [0.45, 1.7], [0, 86], 8) +
      post(g, -190, 0.45, 90),
    layers: [swoosh(a.tip, [14, 50], CONTACT - 0.13, CONTACT + 0.22), a.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: arc(high, met, 14, ARRIVE, CONTACT)(c), turn: c * 200 }),
    enter: [-60, 20],
    leave: [-700, -120],
  }
}
