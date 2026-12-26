import { solo, swing, type Act } from '../acting'
import { STAND } from '../pose'
import { HELD } from '../things/held'

export const signal: Act = {
  cast: ['student'],
  make: (w) =>
    solo(
      w!,
      2.4,
      0,
      {
        pose: (c) => ({
          ...STAND,
          lean: 1 + 2 * swing(c, 2.4),
          an: 14,
          af: 14,
          tn: -4,
          tf: 6,
          sf: 164 + 14 * swing(c, 2.4),
          ef: 8,
          sn: -30,
          en: 14,
          hd: -26,
        }),
        held: { far: HELD.phone },
      },
      { loop: true },
    ),
}
