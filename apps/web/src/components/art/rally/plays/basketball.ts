import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND, clamp, ease } from '../../pose'
import { ground, hall } from '../court'
import { HOLD, player, type Play } from '../play'
import { p } from '../../things/markup'
import { still } from '../../draw'

const ARRIVE = 1.02
const CONTACT = 1.48

const GATHER = s({
  lean: 28,
  tn: 50,
  kn: 80,
  tf: 8,
  kf: 62,
  sn: -40,
  en: 60,
  sf: -20,
  ef: 60,
  hd: -24,
})
/** Caught in the air: the far arm carries the ball, so the face stays free; the front knee is up. */
const CAUGHT = s({
  lean: 2,
  tn: 66,
  kn: 96,
  an: 30,
  tf: -14,
  kf: 34,
  af: 50,
  h: 72,
  sn: 34,
  en: 74,
  sf: 158,
  ef: 24,
  hd: -18,
})
const COCKED = s({
  lean: -8,
  tn: 72,
  kn: 102,
  an: 30,
  tf: -22,
  kf: 50,
  af: 50,
  h: 100,
  sn: 58,
  en: 50,
  sf: 168,
  ef: 30,
  hd: -14,
})
const SLAM = s({
  lean: 16,
  tn: 44,
  kn: 84,
  an: 30,
  tf: -14,
  kf: 54,
  af: 50,
  h: 98,
  sn: -46,
  en: 50,
  sf: 126,
  ef: 6,
  hd: -8,
})
const HANG = s({
  lean: 6,
  tn: 40,
  kn: 70,
  an: 30,
  tf: 16,
  kf: 60,
  af: 40,
  h: 84,
  sn: -30,
  en: 40,
  sf: 138,
  ef: 2,
  hd: -6,
})

export function basketball(): Play {
  const moves = keys(
    [0, s({ lean: 20, tn: 30, kn: 40, sn: -30, en: 70, sf: 30, ef: 70 }, STAND)],
    [0.62, GATHER],
    [ARRIVE, CAUGHT],
    [1.34, COCKED],
    [CONTACT - 0.12, COCKED],
    [CONTACT, SLAM, 'line'],
    [CONTACT + HOLD, SLAM],
    [CONTACT + 0.42, HANG],
    [CONTACT + 0.7, HANG],
  )
  const a = player({
    who: person('centre'),
    x: 0,
    open: 'spread',
    go: (c) => -90 * (1 - ease(clamp((c - 0.35) / 1.13))),
    pose: moves,
  })
  const g = ground(-112, 80)
  const inHand = (c: number) => {
    const q = moves(c)
    const up = ((q.sf + q.ef) * Math.PI) / 180
    return a.joints(c, (j) => [j.handFar[0] + Math.sin(up) * 20, j.handFar[1] + Math.cos(up) * 20])
  }
  // The ring hangs where the arm brings the ball down.
  const down = inHand(CONTACT)
  const [rx, ry] = [down[0] + 4, down[1] + 12]
  const around = (m: string) => still(m, `translate(${rx} ${ry})`)
  return {
    sport: 'basketball',
    goes: 1,
    ball: 'basketball',
    size: 1.3,
    wide: { at: [36, -304], on: [0.66, 0.5], w: 270, h: 196 },
    tall: { at: [24, -197], on: [0.47, 0.52], w: 270, h: 440 },
    rise: [
      [0.55, 80],
      [ARRIVE, -18],
      [1.36, -28],
      [CONTACT, 0],
    ],
    wall: '--court-futsal',
    floor: '--kit-cream-dark',
    court:
      hall(-112, 60) +
      p(
        'r-paint',
        g.line([-800, 0.5], [800, 0.5]) + g.area([-60, 0.7], [170, 0.7], [170, 1.35], [-60, 1.35]),
      ) +
      p(
        'r-pole',
        `M${rx + 112} -70V${ry + 20}L${rx + 60} ${ry - 40}V${ry - 14}L${rx + 96} ${ry + 32}V-70Z`,
      ),
    layers: [
      around(
        p('f-white', 'M44 -104L64 -90V24L44 10Z') +
          p('sh', 'M58 -94L64 -90V24L58 20Z') +
          p('s-tomato mid', 'M49 -56L59 -49V-5L49 -12Z') +
          p('s-tomato', 'M44 -2L26 0A26 7 0 0 0 -26 0'),
      ),
      a.layer,
      around(
        p(
          's-white thin',
          'M-25 2L-14 48M25 2L14 48M-13 5L2 50M13 5L-2 50M0 6L-14 38M0 6L14 38M-19 24H19',
        ) + p('s-tomato', 'M-26 0A26 7 0 0 0 26 0'),
      ),
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: inHand(c), turn: 0 }),
    enter: [40, 260],
    leave: [120, 640],
  }
}
