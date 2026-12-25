import { s, ball, solo, keys, CROUCH, type Act } from '../acting'
import { STAND, clamp, mix } from '../pose'

const RISE = s({
  lean: -14,
  tn: -14,
  kn: 62,
  tf: 14,
  kf: 84,
  an: 50,
  af: 60,
  h: 46,
  sn: -64,
  en: 54,
  sf: 72,
  ef: 64,
  hd: -16,
})
const NOD = s({
  lean: 20,
  tn: 6,
  kn: 54,
  tf: 26,
  kf: 70,
  an: 40,
  af: 50,
  h: 48,
  sn: -78,
  en: 60,
  sf: 46,
  ef: 80,
  hd: 6,
})
const HEADED = [60, -250] as const

export const header: Act = {
  cast: ['striker'],
  make: (w) =>
    solo(
      w!,
      2.2,
      0.72,
      {
        pose: keys(
          [0, STAND],
          [0.34, CROUCH],
          [0.62, RISE],
          [0.74, NOD, 'line'],
          [1.05, s({ h: 0 }, CROUCH)],
          [1.6, STAND],
        ),
      },
      {
        view: [-100, -290, 230, 302],
        after: (a) => [
          ball(a, 'football', (c) => {
            const k = clamp(c / 0.72)
            const f = (c - 0.72) / 0.5
            return k < 1
              ? {
                  at: [mix(130, HEADED[0], k), mix(-290, HEADED[1], k)],
                  turn: k * -300,
                  show: clamp(c * 5),
                }
              : {
                  at: [HEADED[0] + f * 150, HEADED[1] + f * 60],
                  turn: f * 500,
                  show: f < 1 ? 1 : 0,
                }
          }),
        ],
      },
    ),
}
