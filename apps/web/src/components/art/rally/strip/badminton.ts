import { CROUCH, keys, s } from '../../acting'
import { person } from '../../people'
import { ground, hall, net, post } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'
import { still } from '../../draw'
import { LUNGER } from './people'

/* A lift out of a deep lunge, high over the net, and the smash on the other side. */

const ARRIVE = 0.9
const CONTACT = 1.8

const READY = s({
  lean: 24,
  tn: 40,
  kn: 64,
  tf: 14,
  kf: 52,
  sn: 24,
  en: 70,
  wn: 10,
  sf: 40,
  ef: 70,
  hd: -14,
})
const LUNGE = s({
  lean: 36,
  tn: 78,
  kn: 80,
  tf: -56,
  kf: 10,
  af: 52,
  sn: 58,
  en: 10,
  wn: 16,
  sf: -72,
  ef: 10,
  hd: -26,
})
const LIFTED = s({ sn: 108, en: 14, wn: 0, lean: 26, sf: -60, hd: -30 }, LUNGE)

const BACK = s({
  lean: -4,
  tn: -22,
  kn: 24,
  tf: 26,
  kf: 30,
  sn: -40,
  en: 96,
  sf: 112,
  ef: 24,
  hd: -20,
})
const COCKED = s({
  lean: -18,
  tn: -30,
  kn: 84,
  an: 60,
  tf: 16,
  kf: 62,
  af: 50,
  h: 14,
  sn: 190,
  en: 150,
  wn: 145,
  sf: 126,
  ef: 10,
  hd: -18,
})
const SMASH = s({
  lean: 18,
  tn: 4,
  kn: 46,
  an: 50,
  tf: 32,
  kf: 60,
  af: 40,
  h: 16,
  sn: 138,
  en: 6,
  sf: 44,
  ef: 96,
  hd: -16,
})
/** The wrist first, then the arm. */
const SNAP = s({ wn: 100, sn: 128, h: 18 }, SMASH)
const DOWN = s({
  wn: 44,
  lean: 34,
  tn: 26,
  kn: 40,
  an: 20,
  tf: 4,
  kf: 48,
  af: 40,
  h: 6,
  sn: 50,
  en: 18,
  sf: -18,
  ef: 74,
  hd: -14,
})

export function badminton(): Play {
  const smasher = player({
    who: person('smasher'),
    x: 14,
    flip: true,
    held: { near: HELD.racket },
    pose: keys(
      [0, READY],
      [ARRIVE, READY],
      [ARRIVE + 0.3, BACK],
      [ARRIVE + 0.44, s({ sf: 110, sn: -30, en: 90 }, CROUCH)],
      [CONTACT - 0.22, COCKED],
      [CONTACT - 0.12, COCKED],
      [CONTACT, SMASH, 'line'],
      [CONTACT + HOLD, SMASH],
      [CONTACT + HOLD + 0.06, SNAP, 'line'],
      [CONTACT + HOLD + 0.2, DOWN],
      [CONTACT + HOLD + 0.6, s({ h: 0 }, CROUCH)],
    ),
  })
  const lunger = player({
    who: LUNGER,
    x: -232,
    held: { near: HELD.racket },
    pose: keys(
      [0, READY],
      [ARRIVE - 0.34, READY],
      [ARRIVE - 0.04, LUNGE],
      [ARRIVE + 0.05, LUNGE],
      [ARRIVE + 0.2, LIFTED],
      [CONTACT + 0.1, LIFTED],
      [CONTACT + 0.7, READY],
    ),
  })
  const low = lunger.tip(ARRIVE, 62)
  const met = smasher.tip(CONTACT, 62)
  const lift = arc(low, met, 40, ARRIVE + 0.05, CONTACT)
  const g = ground(-74, -260)
  return {
    sport: 'badminton',
    goes: -1,
    ball: 'shuttle',
    size: 1.1,
    cam: { x: 4, on: 0.65, from: 228, w: 456, h: 298, tall: true },
    wall: '--court-tennis',
    floor: '--court-tennis',
    court:
      hall(-74, 10) +
      p(
        'r-paint',
        g.line([-3000, 0.45], [3000, 0.45]) +
          g.line([-3000, 0.56], [3000, 0.56]) +
          g.line([150, 0.45], [150, 2]) +
          g.line([-200, 0.45], [-200, 2]),
      ),
    layers: [
      still(
        post(g, -92, 0.45, 160) +
          net(g, -92, [0.45, 1.12], [86, 156], 7) +
          post(g, -92, 1.12, 160, 5),
      ),
      swoosh(lunger.tip, [40, 78], ARRIVE - 0.02, ARRIVE + 0.24),
      lunger.layer,
      swoosh(smasher.tip, [40, 78], CONTACT - 0.11, CONTACT + 0.22),
      smasher.layer,
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: lift(c), turn: 0 }),
    enter: [-200, 160],
    leave: [-760, 300],
  }
}
