import { solo, swing, type Act } from '../acting'
import { STAND } from '../pose'
import { HELD } from '../things/held'

/** Where the ball went: head back, a straight arm and a finger. */
export const lookUp: Act = {
  cast: ['veteran'],
  make: (w) =>
    solo(
      w!,
      3,
      0,
      {
        pose: (c) => ({
          ...STAND,
          lean: -5,
          sf: 134 + 2 * swing(c, 1.5),
          ef: 2,
          sn: -46,
          en: 98,
          hd: -26 + 3 * swing(c, 3),
        }),
        held: { far: HELD.finger },
      },
      { loop: true, view: [-90, -260, 200, 272] },
    ),
}
