import { s, ball, solo, keys, type Act } from '../acting'
import { STAND, clamp, ease, mix } from '../pose'

const DIVE_LOW = s({
  lean: 36,
  tn: 58,
  kn: 92,
  tf: 20,
  kf: 84,
  sn: 30,
  en: 60,
  sf: 46,
  ef: 60,
  hd: -20,
})
const DIVE = s({
  lean: 66,
  tn: -52,
  kn: 22,
  tf: -18,
  kf: 62,
  an: 60,
  af: 50,
  h: 58,
  sn: 118,
  en: 8,
  sf: 108,
  ef: 10,
  hd: -30,
})
const DIVED = s({
  lean: 84,
  tn: -78,
  kn: 16,
  tf: -62,
  kf: 40,
  an: 80,
  af: 70,
  h: 0,
  sn: 92,
  en: 14,
  sf: 88,
  ef: 16,
  hd: -40,
})

export const save: Act = {
  cast: ['keeper'],
  make: (w) =>
    solo(
      w!,
      2.6,
      0.56,
      {
        pose: keys(
          [0, STAND],
          [0.3, DIVE_LOW],
          [0.56, DIVE],
          [0.86, DIVED],
          [1.5, DIVED],
          [2.2, STAND],
        ),
        go: (c) => mix(0, 64, clamp((c - 0.3) / 0.5)) - 64 * ease(clamp((c - 1.5) / 0.7)),
      },
      {
        view: [-110, -200, 330, 212],
        after: (a) => [
          ball(a, 'football', (c, j) => {
            const held = [
              (j.hand[0] + j.handFar[0]) / 2 + 13,
              (j.hand[1] + j.handFar[1]) / 2 - 4,
            ] as const
            const k = clamp(c / 0.56)
            return k < 1
              ? {
                  at: [mix(260, held[0], k), mix(-60, held[1], k)],
                  turn: k * -400,
                  show: clamp(c * 6),
                }
              : { at: held, show: c > 1.7 ? clamp((2 - c) * 4) : 1 }
          }),
        ],
      },
    ),
}
