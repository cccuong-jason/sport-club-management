import { CHAIR, solo, swing, type Act } from '../acting'
import { STAND } from '../pose'

export const wave: Act = {
  cast: ['friend'],
  make: (w) =>
    solo(
      w!,
      1.6,
      0.2,
      {
        pose: (c) => ({
          ...(w!.chair ? { ...CHAIR, gn: 0, gf: 0 } : STAND),
          lean: 2,
          sf: 118,
          ef: 34 + 26 * swing(c, 0.8),
          sn: -46,
          en: 98,
          hd: -8,
        }),
        open: true,
      },
      { loop: true, view: [-100, -260, 200, 272] },
    ),
}
