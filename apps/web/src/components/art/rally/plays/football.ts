import { keys, s } from '../../acting'
import { person } from '../../people'
import { STAND } from '../../pose'
import { boards, ground, hall, mown } from '../court'
import { arc, HOLD, player, type Play } from '../play'
import { p } from '../../things/markup'

const ARRIVE = 0.95
const CONTACT = 2.05

/** The knee comes up under the ball. */
const THIGH = s({
  lean: -9,
  tn: 84,
  kn: 88,
  an: 24,
  tf: 2,
  kf: 8,
  sn: -58,
  en: 34,
  sf: 74,
  ef: 30,
  hd: 14,
})
const WIND = s({
  lean: 8,
  tn: -46,
  kn: 92,
  an: 60,
  tf: 14,
  kf: 30,
  sn: 62,
  en: 26,
  sf: -44,
  ef: 24,
  hd: 0,
})
/** A volley at the height of the hip, the body laid back against the leg. */
const HIT = s({
  lean: -34,
  tn: 86,
  kn: 4,
  an: 12,
  tf: 8,
  kf: 22,
  sn: -66,
  en: 22,
  sf: 92,
  ef: 14,
  hd: 24,
})
const THROUGH = s({
  lean: -26,
  tn: 112,
  kn: 22,
  an: 20,
  tf: 2,
  kf: 10,
  af: 24,
  h: 8,
  sn: -84,
  en: 26,
  sf: 58,
  ef: 40,
  hd: 18,
})

export function football(): Play {
  const who = person('striker')
  const a = player({
    who,
    x: -20,
    pose: keys(
      [0, STAND],
      [0.5, s({ tn: 10, kn: 20, tf: 6, kf: 14, lean: 4, sn: -30, sf: 40, ef: 40, en: 30 })],
      [ARRIVE - 0.04, THIGH],
      [ARRIVE + 0.05, THIGH],
      [1.8, WIND],
      [CONTACT - 0.13, WIND],
      [CONTACT, HIT, 'line'],
      [CONTACT + HOLD, HIT],
      [CONTACT + HOLD + 0.2, THROUGH],
      [CONTACT + HOLD + 0.8, STAND],
    ),
  })
  const knee = a.joints(ARRIVE, () => [42, -122])
  const met = a.joints(CONTACT, (j) => [j.toe[0] + 1, j.toe[1] - 17])
  const g = ground(-116, 60)
  return {
    sport: 'football',
    goes: 1,
    ball: 'football',
    size: 1.15,
    wide: { at: [38, -170], on: [0.62, 0.5], w: 274, h: 200 },
    tall: { at: [24, -108], on: [0.5, 0.56], w: 268, h: 330 },
    wall: '--brand-pitch',
    floor: '--court-football',
    court:
      hall(-116, 60) +
      boards(-116, 22) +
      mown(g, 0, 3) +
      p('r-paint', g.line([-900, 0.32], [900, 0.32]) + g.line([130, 0.32], [130, 1.6])) +
      goalMouth(g),
    layers: [a.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({ at: arc(knee, met, 74, ARRIVE, CONTACT)(c), turn: (c - ARRIVE) * -260 }),
    enter: [-150, 300],
    leave: [620, -160],
  }
}
const goalMouth = (g: ReturnType<typeof ground>) =>
  p(
    'r-mesh',
    [0, 1, 2, 3, 4, 5, 6, 7]
      .map((i) => g.line([270 + i * 40, 0.36, 0], [270 + i * 40, 0.36, 230]))
      .join('') +
      [40, 80, 120, 160, 200].map((u) => g.line([270, 0.36, u], [550, 0.36, u])).join(''),
  ) + p('r-frame', g.line([270, 0.36, 0], [270, 0.36, 235], [550, 0.36, 235], [550, 0.36, 0]))
