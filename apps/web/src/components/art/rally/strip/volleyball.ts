import { CROUCH, keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { p } from '../../things/markup'
import { still } from '../../draw'
import { LIBERO } from './people'

/* A spike past the block, and the dig on one knee far behind it: high on the right, low on the left. */

const ARRIVE = 0.95
const SPIKE_AT = 1.46
const CONTACT = 1.88

const COCKED = s({
  lean: -16,
  tn: -26,
  kn: 78,
  tf: 8,
  kf: 66,
  an: 50,
  af: 50,
  h: 22,
  sn: 186,
  en: 140,
  sf: 138,
  ef: 14,
  hd: -16,
})
const SPIKE = s({
  lean: 14,
  tn: -2,
  kn: 50,
  tf: 26,
  kf: 52,
  an: 44,
  af: 40,
  h: 24,
  sn: 150,
  en: 4,
  sf: 34,
  ef: 92,
  hd: -14,
})
const SPIKED = s({
  lean: 16,
  tn: 6,
  kn: 34,
  tf: 26,
  kf: 44,
  an: 16,
  af: 10,
  h: 14,
  sn: 24,
  en: 30,
  sf: -24,
  ef: 50,
  hd: -12,
})
const LOW = s({ lean: 14, tn: 40, kn: 74, tf: 34, kf: 70, sn: 44, en: 92, sf: 54, ef: 92, hd: -22 })
const WALL = s({
  lean: 6,
  tn: -10,
  kn: 30,
  tf: 10,
  kf: 24,
  an: 50,
  af: 50,
  h: 20,
  sn: 164,
  en: 5,
  sf: 170,
  ef: 2,
  hd: -8,
})
const READY = s({
  lean: 38,
  tn: 58,
  kn: 86,
  tf: 20,
  kf: 74,
  sn: 40,
  en: 34,
  sf: 52,
  ef: 30,
  hd: -26,
})
/** One knee on the floor, both forearms under the ball. */
const DIG = s({
  lean: 30,
  tn: 88,
  kn: 92,
  tf: -14,
  kf: 76,
  af: 70,
  sn: 60,
  en: 6,
  sf: 64,
  ef: 4,
  hd: -24,
})
const DUG = s({ lean: 20, sn: 84, sf: 88, hd: -30 }, DIG)

export function volleyball(): Play {
  const hitter = player({
    who: person('setter'),
    x: 43,
    flip: true,
    open: 'spread',
    // Up to the net, and a step back from it.
    go: (c) =>
      -10 * (1 - Math.min(1, c / 1.3)) - 22 * Math.max(0, Math.min(1, (c - SPIKE_AT - 0.08) / 0.3)),
    pose: keys(
      [0, s({ lean: 12 }, STAND)],
      [0.7, STAND],
      [1.06, CROUCH],
      [1.3, COCKED],
      [SPIKE_AT - 0.1, COCKED],
      [SPIKE_AT, SPIKE, 'line'],
      [SPIKE_AT + 0.06, SPIKE],
      [SPIKE_AT + 0.24, SPIKED],
      [2.2, s({ h: 0 }, CROUCH)],
    ),
  })
  const blocker = player({
    who: person('friend'),
    x: -75,
    open: 'spread',
    pose: keys([0, LOW], [1.08, LOW], [1.4, WALL], [SPIKE_AT + 0.1, WALL], [SPIKE_AT + 0.5, LOW]),
  })
  const digger = player({
    who: LIBERO,
    x: -236,
    go: (c) => 14 * Math.max(0, Math.min(1, (c - SPIKE_AT) / 0.3)),
    pose: keys(
      [0, READY],
      [SPIKE_AT, READY],
      [CONTACT - 0.1, DIG],
      [CONTACT + HOLD, DIG],
      [CONTACT + HOLD + 0.2, DUG],
    ),
  })
  const spiked = hitter.tip(SPIKE_AT, 24)
  const met = digger.joints(CONTACT, (j) => [j.hand[0] - 6, j.hand[1] - 19])
  const set = [spiked[0] - 14, spiked[1] + 4] as const
  const up = arc(set, spiked, 4, ARRIVE, SPIKE_AT)
  const down = arc(spiked, met, -16, SPIKE_AT + 0.06, CONTACT)
  const g = ground(-74, -110)
  return {
    sport: 'volleyball',
    goes: -1,
    ball: 'volleyball',
    size: 1.15,
    cam: { x: 0, on: 0.65, from: 217, w: 440, h: 282, tall: true },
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
      still(post(g, 0, 0.62, 222)),
      blocker.layer,
      still(net(g, 0, [0.62, 1.12], [132, 212]) + post(g, 0, 1.12, 216, 5)),
      swoosh(hitter.tip, [4, 22], SPIKE_AT - 0.1, SPIKE_AT + 0.16),
      hitter.layer,
      digger.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: c < SPIKE_AT + 0.06 ? up(c) : down(c), turn: c * 160 }),
    enter: [0, -160],
    leave: [-160, -620],
  }
}
