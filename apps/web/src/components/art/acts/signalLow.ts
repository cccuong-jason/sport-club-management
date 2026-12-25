import { solo, swing, type Act } from '../acting'
import { STAND, far } from '../pose'
import { HELD, RACKET_BAG } from '../things/held'

export const signalLow: Act = {
  cast: ['late'],
  make: (w) =>
    solo(
      w!,
      3,
      0,
      {
        pose: (c) => ({
          ...STAND,
          ...far(50, -150),
          wf: 12 + 3 * swing(c, 3),
          sn: -46,
          en: 98,
          hd: 14,
        }),
        held: { far: HELD.phone, back: RACKET_BAG },
      },
      { loop: true },
    ),
}
