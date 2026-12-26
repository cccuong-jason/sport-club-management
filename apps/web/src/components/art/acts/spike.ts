import { s, ball, solo, meets, keys, CROUCH, type Act } from '../acting'
import { STAND, clamp, mix } from '../pose'

const COCKED = s({
  lean: -16,
  tn: -26,
  kn: 76,
  tf: 10,
  kf: 62,
  an: 50,
  af: 50,
  h: 44,
  sn: 196,
  en: 84,
  sf: 142,
  ef: 14,
  hd: -14,
})
const SPIKE = s({
  lean: 8,
  tn: -4,
  kn: 52,
  tf: 24,
  kf: 50,
  an: 44,
  af: 40,
  h: 50,
  sn: 178,
  en: -4,
  sf: 42,
  ef: 84,
  hd: -14,
})
const SPIKED = s({
  lean: 28,
  tn: 4,
  kn: 34,
  tf: 28,
  kf: 44,
  an: 16,
  af: 10,
  h: 10,
  sn: 58,
  en: 20,
  sf: -20,
  ef: 60,
  hd: -10,
})

export const spike: Act = {
  cast: ['setter'],
  make: (w) => {
    const met = meets(w!, SPIKE, 20)
    return solo(
      w!,
      2.2,
      0.78,
      {
        pose: keys(
          [0, STAND],
          [0.34, CROUCH],
          [0.64, COCKED],
          [0.78, SPIKE, 'line'],
          [1, SPIKED],
          [1.6, STAND],
        ),
        open: true,
      },
      {
        view: [-100, -290, 220, 302],
        after: (a) => [
          ball(a, 'volleyball', (c) => {
            const k = clamp(c / 0.78)
            const f = (c - 0.78) / 0.34
            return k < 1
              ? {
                  at: [mix(met[0] + 40, met[0], k), mix(-190, met[1], 1 - (1 - k) ** 2)],
                  turn: k * 160,
                  show: clamp(c * 5),
                }
              : { at: [met[0] + f * 170, met[1] + f * 230], turn: f * 500, show: f < 1 ? 1 : 0 }
          }),
        ],
      },
    )
  },
}
