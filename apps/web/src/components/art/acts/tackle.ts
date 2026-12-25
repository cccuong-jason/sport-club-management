import { s, ball, solo, keys, type Act } from '../acting'
import { moving } from '../draw'
import { STAND, clamp, mix, near, run } from '../pose'

const { PI, sin } = Math

const SLIDE = s({
  lean: -34,
  tn: 84,
  kn: 4,
  tf: 82,
  kf: 158,
  an: -20,
  af: 60,
  ...near(-56, -6),
  sf: 104,
  ef: 24,
  hd: 22,
})

export const tackle: Act = {
  cast: ['back'],
  make: (w) =>
    solo(
      w!,
      2.4,
      0.62,
      {
        pose: keys([0, run(0.6)], [0.4, SLIDE], [1.3, SLIDE], [2, STAND]),
        go: (c) => mix(-70, 0, 1 - (1 - clamp(c / 0.9)) ** 2),
      },
      {
        view: [-120, -210, 300, 222],
        before: [
          moving('<path class="s-cream mid" d="M-70 -6H-120M-64 -14H-96M-74 2H-104"/>', (c) => ({
            t: 'translate(0)',
            o: c > 0.35 && c < 0.95 ? 0.7 : 0,
          })),
        ],
        after: (a) => [
          ball(a, 'football', (c) => {
            const f = clamp((c - 0.62) / 0.6)
            return {
              at: [114 + f * 70, -14 - 26 * sin(f * PI)],
              turn: f * 360,
              show: f < 1 ? 1 : 0,
            }
          }),
        ],
      },
    ),
}
