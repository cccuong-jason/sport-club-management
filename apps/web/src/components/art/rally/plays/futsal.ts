import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND, clamp, ease } from '../../pose'
import { ground, hall, net } from '../court'
import { arc, HOLD, player, type Play } from '../play'
import { p } from '../../things/markup'
import { still } from '../../draw'

const ARRIVE = 1
const CONTACT = 1.6

const SET = s({ lean: 24, tn: 42, kn: 70, tf: 22, kf: 60, sn: 34, en: 66, sf: 52, ef: 66, hd: -18 })
const PUSH = s({
  lean: 44,
  tn: 60,
  kn: 88,
  tf: -14,
  kf: 40,
  af: 30,
  sn: 58,
  en: 54,
  sf: 74,
  ef: 50,
  hd: -28,
})
const DIVE = s({
  lean: 66,
  tn: -58,
  kn: 18,
  tf: -26,
  kf: 66,
  an: 66,
  af: 50,
  h: 66,
  sn: 116,
  en: 8,
  sf: 92,
  ef: 8,
  hd: -46,
})
const LANDED = s({
  lean: 82,
  tn: -76,
  kn: 16,
  tf: -60,
  kf: 44,
  an: 80,
  af: 70,
  h: 4,
  sn: 104,
  en: 14,
  sf: 84,
  ef: 16,
  hd: -40,
})
const WIND = s({
  lean: 6,
  tn: -50,
  kn: 86,
  an: 50,
  tf: 14,
  kf: 20,
  sn: 58,
  en: 30,
  sf: -44,
  ef: 30,
})
const SHOT = s({
  lean: 14,
  tn: 50,
  kn: 10,
  an: 30,
  tf: -6,
  kf: 16,
  sn: -56,
  en: 30,
  sf: 60,
  ef: 40,
})

export function futsal(): Play {
  const keeper = player({
    who: person('keeper'),
    x: -96,
    open: true,
    go: (c) => 62 * clamp((c - 1.18) / 0.42) + 16 * ease(clamp((c - CONTACT - HOLD) / 0.3)),
    pose: keys(
      [0, SET],
      [0.9, SET],
      [1.2, PUSH],
      [CONTACT - 0.06, DIVE],
      [CONTACT + HOLD, DIVE],
      [CONTACT + HOLD + 0.34, LANDED],
    ),
  })
  const g = ground(-112, 30)
  const D = 0.66
  const [sx, sy] = g.at(226, D)
  const shooter = player({
    who: person('winger'),
    x: sx,
    y: sy,
    scale: D,
    flip: true,
    pose: keys(
      [0, s({ lean: 14, tn: 20, kn: 30 }, STAND)],
      [0.74, WIND],
      [ARRIVE - 0.12, WIND],
      [ARRIVE, SHOT, 'line'],
      [ARRIVE + 0.08, SHOT],
      [ARRIVE + 0.6, STAND],
    ),
  })
  const from = shooter.joints(ARRIVE, (j) => [j.toe[0] + 6, j.toe[1] - 6])
  const met = keeper.joints(CONTACT, (j) => [
    Math.max(j.hand[0], j.handFar[0]) + 22,
    (j.hand[1] + j.handFar[1]) / 2 - 2,
  ])
  return {
    sport: 'futsal',
    goes: 1,
    ball: 'football',
    size: 1.1,
    wide: { at: [18, -140], on: [0.52, 0.55], w: 330, h: 180 },
    tall: { at: [10, -106], on: [0.45, 0.56], w: 352, h: 400 },
    wall: '--court-tennis',
    floor: '--court-kitchen',
    court:
      hall(-112, 40) +
      p(
        'r-paint',
        g.line([-800, 0.45], [800, 0.45]) +
          g.line([-120, 0.45], [-120, 2]) +
          `M${g.at(-120, 0.62).join(' ')}Q${g.at(250, 0.7).join(' ')} ${g.at(170, 1.5).join(' ')}`,
      ),
    layers: [
      still(
        net(g, -190, [0.55, 1.5], [0, 186], 20) +
          p('r-frame', g.line([-120, 0.55, 0], [-120, 0.55, 186], [-120, 1.5, 186])),
      ),
      shooter.layer,
      keeper.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: arc(from, met, 6, ARRIVE + 0.03, CONTACT)(c), turn: c * -500 }),
    enter: [120, 200],
    leave: [420, -420],
  }
}
