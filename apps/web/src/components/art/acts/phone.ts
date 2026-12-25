import { solo, swing, UNDER_ARM, PHONE, type Act } from '../acting'
import { HELD } from '../things/held'

export const phone: Act = {
  cast: ['organiser'],
  make: (w) =>
    solo(
      w!,
      3,
      0,
      {
        pose: (c) => ({ ...PHONE, hd: 14 + 3 * swing(c, 3), fy: -152 + swing(c, 1.5) }),
        held: { far: HELD.phone, side: UNDER_ARM('football') },
      },
      { loop: true },
    ),
}
