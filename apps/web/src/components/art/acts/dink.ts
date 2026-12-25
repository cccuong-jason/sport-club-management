import { s, ball, solo, meets, keys, type Act } from '../acting'
import { clamp, keyed, mix, type Key } from '../pose'
import { HELD } from '../things/held'

const { PI, sin } = Math

const DINK_A = s({
  lean: 34,
  tn: 56,
  kn: 66,
  tf: -16,
  kf: 38,
  af: 30,
  sn: 10,
  en: 34,
  sf: -34,
  ef: 60,
  hd: -14,
  wn: 20,
})
const DINK_B = s({
  lean: 38,
  tn: 60,
  kn: 68,
  tf: -18,
  kf: 36,
  af: 30,
  sn: 54,
  en: 22,
  sf: -44,
  ef: 60,
  hd: -18,
  wn: 26,
})
const DINK: Key[] = [
  [0, DINK_A],
  [0.42, DINK_A],
  [0.7, DINK_B],
  [1.1, DINK_B],
  [1.8, DINK_A],
]

export const dink: Act = {
  cast: ['student'],
  make: (w) => {
    const met = meets(w!, keyed(0.6, DINK), 34)
    return solo(
      w!,
      1.8,
      0.6,
      { pose: keys(...DINK), held: { near: HELD.paddle } },
      {
        loop: true,
        view: [-90, -210, 260, 222],
        after: (a) => [
          ball(a, 'pickle', (c) => {
            const k = clamp(c / 0.6)
            const f = clamp((c - 0.6) / 0.9)
            return k < 1
              ? {
                  at: [mix(160, met[0], k), mix(-20, met[1], k) - 40 * sin(k * PI)],
                  show: clamp(c * 6),
                }
              : {
                  at: [met[0] + f * 74, met[1] - 88 * sin(f * PI * 0.62)],
                  turn: f * 200,
                  show: clamp((1 - f) * 6),
                }
          }),
        ],
      },
    )
  },
}
