import { s, keys, CROUCH, type Act } from '../acting'
import { type Person } from '../body'
import { actor, moving, type Actor } from '../draw'
import { STAND, clamp, near } from '../pose'

export const highFive: Act = {
  cast: ['striker', 'smasher'],
  make: (a, b) => {
    const met = 1.0
    const side = (w: Person, x: number, flip: boolean): Actor => {
      const k = w.tall
      const up = s({
        lean: 9,
        tn: 46,
        kn: 78,
        tf: -8,
        kf: 14,
        an: 20,
        af: 34,
        h: 16,
        ...near(46 / k, -222 / k),
        sf: -34,
        ef: 60,
        hd: -14,
      })
      return {
        who: w,
        x,
        flip,
        open: true,
        pose: keys(
          [0, STAND],
          [0.6, s({ sn: -40, en: 60 }, CROUCH)],
          [met, up],
          [met + 0.16, up],
          [1.6, STAND],
        ),
      }
    }
    const pair = [side(a!, -46, false), side(b!, 46, true)].map(actor)
    return {
      view: [-130, -290, 260, 302],
      seconds: 2.4,
      poster: met,
      layers: [
        ...pair,
        moving(
          '<path class="f-sun" d="M-3 -14L0 -40L4 -14ZM12 -8L34 -24L17 -2ZM-12 -8L-34 -24L-17 -2Z"/>',
          (c) => {
            const k = (c - met + 0.02) / 0.3
            return {
              t: `translate(0 -230) scale(${(0.7 + clamp(k) * 0.6).toFixed(2)})`,
              o: k >= 0 && k < 1 ? 1 - k * k : 0,
            }
          },
        ),
      ],
    }
  },
}
