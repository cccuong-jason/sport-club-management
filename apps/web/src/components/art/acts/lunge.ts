import { s, solo, keys, type Act } from '../acting'
import { STAND } from '../pose'

const LUNGE = s({
  lean: 2,
  tn: 74,
  kn: 78,
  tf: -42,
  kf: 12,
  af: 40,
  sn: 190,
  en: 2,
  sf: 168,
  ef: 6,
  hd: -12,
})

export const lunge: Act = {
  cast: ['setter'],
  make: (w) =>
    solo(w!, 2.8, 0.9, {
      pose: keys([0, STAND], [0.8, LUNGE], [1.6, s({ lean: 0 }, LUNGE)], [2.6, STAND]),
    }),
}
