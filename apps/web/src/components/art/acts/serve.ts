import { s, ball, solo, meets, keys, type Act } from '../acting'
import { STAND, clamp, mix } from '../pose'
import { HELD } from '../things/held'

const TOSS = s({
  lean: -12,
  tn: 14,
  kn: 34,
  tf: 24,
  kf: 40,
  sn: 208,
  en: 96,
  sf: 172,
  ef: 6,
  hd: -30,
})
const SERVE = s({
  lean: 12,
  tn: -10,
  kn: 10,
  tf: 12,
  kf: 26,
  an: 40,
  af: 30,
  h: 14,
  sn: 162,
  en: 8,
  sf: 46,
  ef: 96,
  hd: -26,
})
const SERVED = s({
  lean: 30,
  tn: 30,
  kn: 30,
  tf: -26,
  kf: 30,
  af: 40,
  sn: 44,
  en: 14,
  sf: -10,
  ef: 80,
  hd: -14,
})

export const serve: Act = {
  cast: ['runner'],
  make: (w) => {
    const met = meets(w!, SERVE, 47)
    return solo(
      w!,
      2.6,
      0.86,
      {
        pose: keys(
          [0, STAND],
          [0.6, TOSS],
          [0.86, TOSS],
          [1.04, SERVE, 'line'],
          [1.26, SERVED],
          [2, STAND],
        ),
        held: { near: HELD.round },
      },
      {
        view: [-110, -330, 230, 342],
        after: (a) => [
          ball(a, 'tennis', (c, j) => {
            const hold = [j.handFar[0] + 4, j.handFar[1] - 12] as const
            if (c < 0.5) return { at: hold, show: clamp(c * 5) }
            const k = clamp((c - 0.5) / 0.54)
            const f = (c - 1.04) / 0.3
            return k < 1
              ? { at: [mix(hold[0], met[0], k), mix(hold[1], met[1], 1 - (1 - k) ** 2)] }
              : { at: [met[0] + f * 200, met[1] + f * 170], show: f < 1 ? 1 : 0 }
          }),
        ],
      },
    )
  },
}
