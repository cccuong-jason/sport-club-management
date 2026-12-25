import { s, solo, keys, toLips, type Act } from '../acting'
import { STAND, far } from '../pose'
import { HELD } from '../things/held'

const DRINK = s({ lean: -8, tn: -10, kn: 4, tf: 14, kf: 8, sn: -44, en: 96, wf: 62, hd: -22 })

export const drink: Act = {
  cast: ['back'],
  make: (w) => {
    const up = toLips(w!, DRINK, 29, -16)
    const more = toLips(w!, s({ hd: -26, wf: 66 }, DRINK), 29, -17)
    const low = s({ sn: -44, en: 96, ...far(48, -128), wf: 150 }, STAND)
    return solo(w!, 3, 1.2, {
      pose: keys([0, low], [0.7, up], [1.3, more], [2, up], [2.8, low]),
      held: { far: HELD.bottle },
    })
  },
}
