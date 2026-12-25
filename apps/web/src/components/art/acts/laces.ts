import { s, solo, swing, type Act } from '../acting'
import { clamp, ease, far, near } from '../pose'

const LACES = s({
  lean: 62,
  tn: 88,
  kn: 96,
  tf: 4,
  kf: 104,
  af: 52,
  ...near(44, -20),
  ...far(56, -20),
  hd: -4,
})

export const laces: Act = {
  cast: ['winger'],
  make: (w) =>
    solo(
      w!,
      2.4,
      0,
      {
        pose: (c) => {
          const k = ease(clamp(Math.abs(swing(c, 2.4)) * 1.3))
          return {
            ...LACES,
            nx: 46 - 13 * k,
            ny: -20 - 13 * k,
            fx: 54 + 12 * k,
            fy: -20 - 12 * k,
          }
        },
      },
      { loop: true, view: [-80, -160, 180, 172] },
    ),
}
