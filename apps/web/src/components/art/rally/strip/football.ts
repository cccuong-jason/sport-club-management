import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND, clamp, ease } from '../../pose'
import { boards, ground, hall, mown } from '../court'
import { arc, HOLD, player, type Play } from '../play'
import { p } from '../../things/markup'

/* A low shot across the whole strip; the keeper flies after it and tips it round the post. */

const ARRIVE = 0.9
const SHOT = 1.42
const CONTACT = 1.92

const TRAP = s({
  lean: 28,
  tn: 46,
  kn: 22,
  an: -12,
  tf: 16,
  kf: 66,
  sn: -50,
  en: 34,
  sf: 62,
  ef: 40,
  hd: 4,
})
const WIND = s({
  lean: 34,
  tn: -28,
  kn: 62,
  an: 56,
  tf: 48,
  kf: 88,
  sn: 58,
  en: 34,
  sf: -50,
  ef: 24,
  hd: 0,
})
const HIT = s({
  lean: 26,
  tn: 52,
  kn: 6,
  an: 30,
  tf: 20,
  kf: 82,
  sn: -62,
  en: 26,
  sf: 74,
  ef: 24,
  hd: 2,
})
/** Half way the knee is still bent: the body stays low. */
const SWING = s({ tn: 26, kn: 66, an: 40, lean: 30, sn: 0, sf: 10 }, HIT)
const THROUGH = s({
  lean: 20,
  tn: 78,
  kn: 14,
  an: 20,
  tf: 16,
  kf: 70,
  af: 14,
  sn: -76,
  en: 24,
  sf: 50,
  ef: 44,
  hd: -4,
})
const AFTER = s({ lean: 24, tn: 34, kn: 62, tf: 4, kf: 50, sn: -30, sf: 40, ef: 50, hd: -8 }, STAND)

const SET = s({ lean: 28, tn: 46, kn: 78, tf: 24, kf: 66, sn: 34, en: 66, sf: 52, ef: 66, hd: -20 })
const PUSH = s({
  lean: 46,
  tn: 62,
  kn: 92,
  tf: -14,
  kf: 44,
  af: 30,
  sn: 58,
  en: 54,
  sf: 74,
  ef: 50,
  hd: -28,
})
const DIVE = s({
  lean: 72,
  tn: -66,
  kn: 18,
  tf: -34,
  kf: 60,
  an: 70,
  af: 54,
  h: 52,
  sn: 112,
  en: 8,
  sf: 94,
  ef: 6,
  hd: -46,
})
const LANDED = s({
  lean: 84,
  tn: -80,
  kn: 14,
  tf: -64,
  kf: 40,
  an: 82,
  af: 72,
  h: 2,
  sn: 100,
  en: 14,
  sf: 84,
  ef: 14,
  hd: -40,
})

export function football(): Play {
  const striker = player({
    who: person('striker'),
    x: -138,
    pose: keys(
      [0, AFTER],
      [ARRIVE - 0.06, TRAP],
      [ARRIVE + 0.05, TRAP],
      [SHOT - 0.18, WIND],
      [SHOT - 0.1, WIND],
      [SHOT - 0.045, SWING, 'line'],
      [SHOT, HIT, 'line'],
      [SHOT + 0.05, HIT],
      [SHOT + 0.26, THROUGH],
      [CONTACT + 0.4, AFTER],
    ),
  })
  const keeper = player({
    who: person('keeper'),
    x: 34,
    y: -12,
    scale: 0.88,
    open: true,
    go: (c) => 50 * clamp((c - 1.5) / 0.42) + 8 * ease(clamp((c - CONTACT - HOLD) / 0.3)),
    pose: keys(
      [0, SET],
      [SHOT - 0.06, SET],
      [1.56, PUSH],
      [CONTACT - 0.06, DIVE],
      [CONTACT + HOLD, DIVE],
      [CONTACT + HOLD + 0.34, LANDED],
    ),
  })
  const at = (c: number) => striker.joints(c, (j) => [j.toe[0] + 10, j.toe[1] - 6] as const)
  const trapped = at(ARRIVE)
  const shot = at(SHOT)
  const met = keeper.joints(CONTACT, (j) => [
    Math.max(j.hand[0], j.handFar[0]) + 20,
    (j.hand[1] + j.handFar[1]) / 2 - 2,
  ])
  const roll = arc(trapped, shot, 0, ARRIVE, SHOT)
  const flies = arc(shot, met, 4, SHOT + 0.04, CONTACT)
  const g = ground(-74)
  const [L, R, D] = [-4, 408, 0.5]
  return {
    sport: 'football',
    goes: 1,
    ball: 'football',
    size: 1.1,
    cam: { x: 0, on: 0.5, w: 460, h: 232 },
    wall: '--brand-pitch',
    floor: '--court-football',
    court:
      hall(-74, 60) +
      boards(-74, 22) +
      mown(g, 0, 3) +
      p('r-paint', g.line([-3000, D], [3000, D]) + g.line([-140, D], [-190, 1.6])) +
      p(
        'r-mesh',
        Array.from({ length: 14 }, (_, i) =>
          g.line([L + i * 32.3, D, 0], [L + i * 32.3, D, 250]),
        ).join('') + [50, 100, 150, 200].map((up) => g.line([L, D, up], [R, D, up])).join(''),
      ) +
      p('r-frame', g.line([L, D, 0], [L, D, 250], [R, D, 250], [R, D, 0])),
    layers: [keeper.layer, striker.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({
      at: c < SHOT + 0.04 ? roll(c) : flies(c),
      turn: (c - ARRIVE) * (c < SHOT ? 60 : 420),
    }),
    enter: [-120, 260],
    leave: [520, -260],
  }
}
