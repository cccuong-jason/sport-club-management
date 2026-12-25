import { s, solo, swing, type Act } from '../acting'
import { near } from '../pose'

const STRETCH = s({
  lean: 2,
  tn: -16,
  kn: 142,
  an: 140,
  tf: 2,
  kf: 3,
  ...near(-33, -103),
  sf: 100,
  ef: 8,
  hd: 0,
})

export const stretch: Act = {
  cast: ['veteran'],
  make: (w) =>
    solo(
      w!,
      3.2,
      0.8,
      {
        pose: (c) => ({
          ...STRETCH,
          sf: 100 + 7 * swing(c, 3.2),
          lean: 2 + 1.6 * swing(c, 1.6),
          ny: -103,
        }),
      },
      { loop: true },
    ),
}
