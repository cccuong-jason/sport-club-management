import { solo, CHAIR, type Act } from '../acting'
import { clamp, ease } from '../pose'

const { PI, sin } = Math

export const push: Act = {
  cast: ['guard'],
  make: (w) =>
    solo(
      w!,
      1.4,
      0.3,
      {
        pose: (c) => {
          const k = ease(clamp(((c % 1.4) / 1.4) * 2)) - ease(clamp(((c % 1.4) / 1.4) * 2 - 1))
          return {
            ...CHAIR,
            lean: 8 + 20 * k,
            nx: -16 + 48 * k,
            ny: -78 + 6 * k - 6 * sin(k * PI),
            gf: 1,
            fx: -4 + 48 * k,
            fy: -78,
            spin: (c / 1.4) * 60,
            hd: -8,
          }
        },
      },
      { loop: true, view: [-90, -220, 190, 232] },
    ),
}
