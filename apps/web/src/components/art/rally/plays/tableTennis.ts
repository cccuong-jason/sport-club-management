import { keys, s } from '../../acting'
import { person } from '../../people'
import { CHAIR } from '../../acting'
import { ground, hall } from '../court'
import { arc, HOLD, player, swoosh, type Play } from '../play'
import { HELD } from '../../things/held'
import { p } from '../../things/markup'
import { still } from '../../draw'

const ARRIVE = 0.95
const RETURN = 1.5
const CONTACT = 2.1
const TOP = 92

const READY = s({
  lean: 24,
  tn: 34,
  kn: 56,
  tf: 16,
  kf: 50,
  sn: 6,
  en: 84,
  wn: 40,
  sf: 30,
  ef: 80,
  hd: -14,
})
const PUSH = s({ sn: 44, en: 52, wn: 40, lean: 28 }, READY)
const WIND = s({
  lean: 4,
  sn: -54,
  en: 60,
  wn: 20,
  sf: 60,
  ef: 70,
  tn: 6,
  kn: 40,
  tf: 24,
  kf: 44,
  hd: -4,
})
const HIT = s({
  lean: 26,
  sn: 66,
  en: 40,
  wn: 24,
  sf: -10,
  ef: 84,
  tn: -8,
  kn: 40,
  tf: 40,
  kf: 50,
  hd: -14,
})
const PAST = s({
  lean: 32,
  sn: 112,
  en: 52,
  wn: 10,
  sf: -30,
  ef: 80,
  tn: -14,
  kn: 44,
  tf: 44,
  kf: 52,
  hd: -18,
})

const SEAT = s({ gn: 0, gf: 0, sn: -10, en: 80, wn: 36, sf: 34, ef: 60, lean: 10 }, CHAIR)
const SEAT_BACK = s({ sn: -50, en: 70, lean: 4 }, SEAT)
const SEAT_HIT = s({ sn: 54, en: 40, lean: 22 }, SEAT)
const SEAT_PAST = s({ sn: 92, en: 52, lean: 24 }, SEAT)

export function tableTennis(): Play {
  const left = player({
    who: person('veteran'),
    x: -122,
    held: { near: HELD.bat },
    open: true,
    pose: keys(
      [0, READY],
      [ARRIVE - 0.2, READY],
      [ARRIVE, PUSH],
      [ARRIVE + 0.08, PUSH],
      [CONTACT - 0.3, WIND],
      [CONTACT - 0.12, WIND],
      [CONTACT, HIT, 'line'],
      [CONTACT + HOLD, HIT],
      [CONTACT + HOLD + 0.16, PAST],
      [CONTACT + HOLD + 0.7, READY],
    ),
  })
  const right = player({
    who: person('guard'),
    x: 128,
    flip: true,
    held: { near: HELD.bat },
    open: true,
    pose: keys(
      [0, SEAT],
      [RETURN - 0.3, SEAT_BACK],
      [RETURN - 0.1, SEAT_BACK],
      [RETURN, SEAT_HIT, 'line'],
      [RETURN + 0.05, SEAT_HIT],
      [RETURN + 0.2, SEAT_PAST],
      [RETURN + 0.6, SEAT],
    ),
  })
  const [first, back, met] = [left.tip(ARRIVE, 28), right.tip(RETURN, 28), left.tip(CONTACT, 28)]
  const hopR = [40, -TOP - 10] as const
  const hopL = [-42, -TOP - 10] as const
  const m1 = ARRIVE + 0.32
  const m2 = RETURN + 0.32
  const ways = [
    [m1, arc(first, hopR, 26, ARRIVE + 0.03, m1)],
    [RETURN, arc(hopR, back, 16, m1, RETURN)],
    [m2, arc(back, hopL, 28, RETURN + 0.02, m2)],
    [CONTACT, arc(hopL, met, 22, m2, CONTACT)],
  ] as const
  const g = ground(-150, 0)
  const [L, R] = [-80, 80]
  const top = (up: number): string =>
    g.area([L, 0.86, up], [R, 0.86, up], [R, 1.22, up], [L, 1.22, up])
  return {
    sport: 'table_tennis',
    goes: 1,
    ball: 'small',
    size: 1.25,
    wide: { at: [4, -142], on: [0.5, 0.56], w: 322, h: 176 },
    tall: { at: [0, -104], on: [0.47, 0.55], w: 336, h: 380 },
    wall: '--brand-ink',
    floor: '--kit-tomato-dark',
    court: hall(-112, 0) + p('r-paint', `M-900 -96H900`),
    layers: [
      right.layer,
      swoosh(right.tip, [10, 38], RETURN - 0.09, RETURN + 0.14),
      left.layer,
      swoosh(left.tip, [10, 38], CONTACT - 0.1, CONTACT + 0.2),
      still(
        p(
          'r-legs',
          g.line([L + 14, 1.14, 0], [L + 14, 1.14, TOP]) +
            g.line([R - 14, 1.14, 0], [R - 14, 1.14, TOP]) +
            g.line([L + 14, 0.94, 0], [L + 14, 0.94, TOP]) +
            g.line([R - 14, 0.94, 0], [R - 14, 0.94, TOP]),
        ) +
          p('f-blue', top(TOP)) +
          p(
            'r-rim',
            g.area([L, 1.22, TOP], [R, 1.22, TOP], [R, 1.22, TOP - 7], [L, 1.22, TOP - 7]),
          ) +
          p('r-paint on', top(TOP) + g.line([L, 1.04, TOP], [R, 1.04, TOP])) +
          p(
            'r-veil',
            g.area([0, 0.84, TOP], [0, 1.25, TOP], [0, 1.25, TOP + 20], [0, 0.84, TOP + 20]),
          ) +
          p('s-white', g.line([0, 0.84, TOP + 20], [0, 1.25, TOP + 20], [0, 1.25, TOP])),
      ),
    ],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: (ways.find(([to]) => c <= to) ?? ways[3])[1](c), turn: 0 }),
    enter: [-240, 60],
    leave: [760, -40],
  }
}
