import { hopping, type Act } from '../acting'
import { actor } from '../draw'

export const cheer: Act = {
  cast: ['back', 'winger', 'keeper'],
  make: (a, b, c) => ({
    view: [-170, -300, 340, 312],
    seconds: 1.8,
    poster: 0.45,
    layers: [
      actor({
        who: a!,
        x: -92,
        pose: hopping(0.9, { lean: -2, sn: 196, en: 4, sf: 158, ef: 10 }, 0.12, 20),
      }),
      actor({
        who: c!,
        x: 92,
        flip: true,
        pose: hopping(0.9, { lean: 0, sn: 200, en: -6, sf: 62, ef: 92 }, 0.8, 16),
      }),
      actor({
        who: b!,
        x: 0,
        pose: hopping(
          0.9,
          { lean: -6, sn: 206, en: -14, sf: 150, ef: 16, tn: 34, kn: 88, tf: -24, kf: 60 },
          0,
          52,
        ),
      }),
    ],
  }),
}
