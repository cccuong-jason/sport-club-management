import { CROUCH, keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { p } from '../../things/markup'
import { still } from '../../draw'
import { BLOCKER } from './people'

/* A spike over the block: a high set, a run up and a jump on one side, two hands on the other. */

const ARRIVE = 0.95
const CONTACT = 1.72
/** They come down from here on. */
const HIT = CONTACT + HOLD

const COCKED = s({
  lean: -14,
  tn: -20,
  kn: 62,
  tf: 4,
  kf: 34,
  an: 55,
  af: 50,
  h: 52,
  sn: 184,
  en: 122,
  sf: 118,
  ef: 8,
  hd: -14,
})
const SPIKE = s({
  lean: 4,
  tn: -10,
  kn: 30,
  tf: 12,
  kf: 14,
  an: 55,
  af: 50,
  h: 60,
  sn: 122,
  en: 0,
  sf: 30,
  ef: 84,
  hd: 2,
})
const SPIKED = s({
  lean: 18,
  tn: 6,
  kn: 22,
  tf: 22,
  kf: 22,
  an: 40,
  af: 36,
  h: 32,
  sn: 40,
  en: 16,
  sf: -20,
  ef: 50,
  hd: -12,
})
const LOW = s({
  lean: 10,
  tn: 34,
  kn: 58,
  tf: 22,
  kf: 52,
  sn: 8,
  en: 112,
  sf: 14,
  ef: 108,
  hd: -18,
})
/** Straight up, the hands before the face and over it. */
const WALL = s({
  lean: 5,
  tn: -4,
  kn: 10,
  tf: 8,
  kf: 6,
  an: 55,
  af: 55,
  h: 16,
  sn: 107,
  en: 42,
  sf: 125,
  ef: 36,
  hd: -2,
})

export function volleyball(): Play {
  const hitter = player({
    who: person('setter'),
    x: 76,
    flip: true,
    open: 'spread',
    // A run up, and a jump that comes down on its own side.
    go: (c) => -20 * (1 - Math.max(0, Math.min(1, (c - 0.8) / 0.5))),
    pose: keys(
      [0, s({ lean: 12 }, STAND)],
      [0.8, STAND],
      [1.3, CROUCH],
      [1.54, COCKED],
      [CONTACT - 0.1, COCKED],
      [CONTACT, SPIKE, 'line'],
      [HIT, SPIKE],
      [HIT + 0.14, SPIKED],
      [HIT + 0.34, s({ h: 0 }, CROUCH)],
      [HIT + 0.8, STAND],
    ),
  })
  const blocker = player({
    who: BLOCKER,
    x: -77,
    open: 'spread',
    pose: keys([0, LOW], [1.36, LOW], [1.64, WALL], [HIT, WALL], [HIT + 0.36, LOW]),
  })
  const met = hitter.tip(CONTACT, 24)
  const set = arc([met[0] - 34, met[1] + 34], met, 26, ARRIVE, CONTACT)
  const g = ground(-74, -110)
  return {
    sport: 'volleyball',
    goes: -1,
    ball: 'volleyball',
    size: 1.15,
    cam: { x: 0, on: 0.605, from: 209, w: 440, h: 324, tall: true },
    wall: '--court-volleyball',
    floor: '--brand-sun',
    court:
      hall(-74, 0) +
      p(
        'r-paint',
        g.line([-3000, 0.5], [3000, 0.5]) +
          g.line([-230, 0.5], [-230, 2]) +
          g.line([190, 0.5], [190, 2]) +
          g.line([0, 0.5], [0, 2]),
      ),
    layers: [
      still(post(g, 0, 0.62, 198)),
      blocker.layer,
      still(net(g, 0, [0.62, 1.12], [118, 190]) + post(g, 0, 1.12, 194, 5)),
      swoosh(hitter.tip, [4, 22], CONTACT - 0.1, HIT + 0.12),
      hitter.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: set(c), turn: c * 160 }),
    enter: [0, -160],
    leave: [-800, 90],
  }
}
