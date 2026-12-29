import { keys, s } from '../../acting'
import { person } from '../../people'
import { clamp, ease } from '../../pose'
import { ground, hall } from '../court'
import { arc, HOLD, player, type Play } from '../play'
import { p } from '../../things/markup'

/* A slide tackle comes in along the floor, and the ball is lifted over it. */

const ARRIVE = 0.9
const CONTACT = 1.72

const READY = s({
  lean: 20,
  tn: 34,
  kn: 50,
  tf: 4,
  kf: 34,
  sn: -30,
  en: 50,
  sf: 40,
  ef: 60,
  hd: -8,
})
/** The sole on the ball, as on a hard floor. */
const SOLE = s({
  lean: 16,
  tn: 52,
  kn: 46,
  an: -10,
  tf: 4,
  kf: 34,
  sn: -48,
  en: 40,
  sf: 56,
  ef: 46,
  hd: 6,
})
const BACK = s({
  lean: 30,
  tn: -20,
  kn: 60,
  an: 40,
  tf: 28,
  kf: 62,
  sn: 40,
  en: 40,
  sf: -44,
  ef: 40,
  hd: 2,
})
const LIFT = s({
  lean: 10,
  tn: 54,
  kn: 16,
  an: -6,
  tf: 4,
  kf: 48,
  sn: -72,
  en: 24,
  sf: 74,
  ef: 24,
  hd: 14,
})
const SWING = s({ tn: 24, kn: 62, an: 10, lean: 20, sn: -16, sf: 14 }, LIFT)
/** And over the leg. */
const OVER = s({
  lean: 12,
  tn: 84,
  kn: 60,
  an: 10,
  tf: -16,
  kf: 70,
  af: 46,
  h: 14,
  sn: -84,
  en: 26,
  sf: 86,
  ef: 24,
  hd: 0,
})

const RUN = s({
  lean: 26,
  tn: 60,
  kn: 70,
  tf: -30,
  kf: 50,
  af: 40,
  sn: -50,
  en: 80,
  sf: 50,
  ef: 80,
  hd: -14,
})
const SLIDE = s({
  lean: -44,
  tn: 84,
  kn: 2,
  an: -16,
  tf: 66,
  kf: 116,
  af: 20,
  sn: -34,
  en: -4,
  sf: 66,
  ef: 24,
  hd: 34,
})

export function futsal(): Play {
  const winger = player({
    who: person('winger'),
    x: -46,
    pose: keys(
      [0, READY],
      [ARRIVE - 0.05, SOLE],
      [1.24, SOLE],
      [CONTACT - 0.2, BACK],
      [CONTACT - 0.12, BACK],
      [CONTACT - 0.05, SWING, 'line'],
      [CONTACT, LIFT, 'line'],
      [CONTACT + HOLD, LIFT],
      [CONTACT + HOLD + 0.2, OVER],
      [CONTACT + HOLD + 0.8, READY],
    ),
  })
  const tackler = player({
    who: person('back'),
    x: 190,
    flip: true,
    open: true,
    go: (c) =>
      46 * (1 - (1 - clamp((c - 1.1) / 0.66)) ** 2) + 12 * ease(clamp((c - CONTACT - HOLD) / 0.4)),
    pose: keys([0, READY], [0.8, READY], [1.12, RUN], [1.44, SLIDE], [3, SLIDE]),
  })
  const toe = (c: number) => winger.joints(c, (j) => [j.toe[0] + 8, j.toe[1]] as const)
  const held = [toe(ARRIVE)[0] - 8, -15] as const
  const met = [toe(CONTACT)[0] + 6, toe(CONTACT)[1] - 16] as const
  const roll = arc(held, met, 0, 1.3, CONTACT)
  const g = ground(-74, 60)
  const [L, R, D, UP] = [210, 420, 0.5, 210]
  /** The posts of a futsal goal are striped. */
  const stripes = (
    from: number,
    to: number,
    at: (v: number) => readonly [number, number, number],
  ) => {
    let d = ''
    for (let v = from; v < to; v += 60) d += g.line(at(v), at(Math.min(to, v + 30)))
    return d
  }
  return {
    sport: 'futsal',
    goes: 1,
    ball: 'football',
    size: 1.05,
    cam: { x: 52, on: 0.5, w: 408, h: 212 },
    wall: '--court-tennis',
    floor: '--court-kitchen',
    court:
      hall(-74, 0) +
      p(
        'r-paint',
        g.line([-3000, D], [3000, D]) +
          `M${g.at(130, D).join(' ')}Q${g.at(60, 1.1).join(' ')} ${g.at(330, 1.5).join(' ')}`,
      ) +
      p(
        'r-mesh',
        Array.from({ length: 10 }, (_, i) => L + (i * (R - L)) / 9)
          .map((x) => g.line([x, D, 0], [x, D, UP]))
          .join('') + [42, 84, 126, 168].map((up) => g.line([L, D, up], [R, D, up])).join(''),
      ) +
      p('r-frame', g.line([L, D, 0], [L, D, UP], [R, D, UP], [R, D, 0])) +
      p(
        's-tomato',
        stripes(0, UP, (v) => [L, D, v]) +
          stripes(0, UP, (v) => [R, D, v]) +
          stripes(L, R, (v) => [v, D, UP]),
      ),
    layers: [tackler.layer, winger.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: roll(c), turn: c * 120 }),
    enter: [-160, 200],
    leave: [420, -560],
  }
}
