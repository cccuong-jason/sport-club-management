import { CROUCH, keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { p } from '../../things/markup'
import { still } from '../../draw'

const ARRIVE = 0.95
const SPIKE_AT = 1.55
const CONTACT = 1.71

const COCKED = s({
  lean: -18,
  tn: -30,
  kn: 82,
  tf: 6,
  kf: 66,
  an: 50,
  af: 50,
  h: 58,
  sn: 206,
  en: 76,
  sf: 138,
  ef: 14,
  hd: -16,
})
const SPIKE = s({
  lean: 12,
  tn: -2,
  kn: 50,
  tf: 26,
  kf: 52,
  an: 44,
  af: 40,
  h: 62,
  sn: 164,
  en: 4,
  sf: 34,
  ef: 92,
  hd: -14,
})
const SPIKED = s({
  lean: 26,
  tn: 6,
  kn: 34,
  tf: 26,
  kf: 44,
  an: 16,
  af: 10,
  h: 30,
  sn: 84,
  en: 14,
  sf: -14,
  ef: 60,
  hd: -12,
})
const LOW = s({ lean: 14, tn: 40, kn: 74, tf: 34, kf: 70, sn: 44, en: 92, sf: 54, ef: 92, hd: -22 })
/** Both arms over the net, the hands bent towards the other side. */
const WALL = s({
  lean: 5,
  tn: -10,
  kn: 30,
  tf: 10,
  kf: 24,
  an: 50,
  af: 50,
  h: 52,
  sn: 166,
  en: 5,
  sf: 172,
  ef: 2,
  hd: -8,
})
const WALLED = s({ h: 40, sn: 158, sf: 162, lean: 0 }, WALL)

export function volleyball(): Play {
  const hitter = player({
    who: person('setter'),
    x: -70,
    open: 'spread',
    go: (c) => -46 * (1 - Math.min(1, c / 1.36)),
    pose: keys(
      [0, s({ lean: 12 }, STAND)],
      [0.7, STAND],
      [1.08, CROUCH],
      [1.36, COCKED],
      [SPIKE_AT - 0.11, COCKED],
      [SPIKE_AT, SPIKE, 'line'],
      [SPIKE_AT + 0.05, SPIKE],
      [SPIKE_AT + 0.24, SPIKED],
      [2.6, s({ h: 0 }, CROUCH)],
    ),
  })
  const blocker = player({
    who: person('friend'),
    x: 84,
    flip: true,
    open: 'spread',
    pose: keys(
      [0, LOW],
      [1.14, LOW],
      [1.48, WALL],
      [CONTACT, WALL],
      [CONTACT + HOLD, WALL],
      [CONTACT + HOLD + 0.2, WALLED],
      [CONTACT + HOLD + 0.62, LOW],
    ),
  })
  const spiked = hitter.tip(SPIKE_AT, 24)
  const blocked = blocker.tip(CONTACT, 14)
  const met = [blocked[0] - 17, blocked[1] + 2] as const
  const set = [spiked[0] + 20, spiked[1] - 14] as const
  const up = arc(set, spiked, 16, ARRIVE, SPIKE_AT)
  const down = arc(spiked, met, 0, SPIKE_AT + 0.05, CONTACT)
  const g = ground(-112, -110)
  return {
    sport: 'volleyball',
    goes: -1,
    ball: 'volleyball',
    size: 1.2,
    wide: { at: [6, -252], on: [0.63, 0.5], w: 340, h: 196, from: 257 },
    tall: { at: [-6, -170], on: [0.42, 0.52], w: 330, h: 430 },
    rise: [
      [0.6, 46],
      [ARRIVE, 8],
      [CONTACT, 0],
    ],
    wall: '--court-volleyball',
    floor: '--brand-sun',
    court:
      hall(-112, 0) +
      p(
        'r-paint',
        g.line([-800, 0.5], [800, 0.5]) +
          g.line([-190, 0.5], [-190, 2]) +
          g.line([190, 0.5], [190, 2]) +
          g.line([0, 0.5], [0, 2]),
      ),
    layers: [
      still(post(g, 0, 0.6, 232)),
      blocker.layer,
      still(net(g, 0, [0.6, 1.3], [142, 226]) + post(g, 0, 1.3, 232, 5)),
      swoosh(hitter.tip, [4, 22], SPIKE_AT - 0.1, SPIKE_AT + 0.16),
      hitter.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: c < SPIKE_AT + 0.05 ? up(c) : down(c), turn: c * 160 }),
    enter: [40, 0],
    leave: [-700, 120],
  }
}
