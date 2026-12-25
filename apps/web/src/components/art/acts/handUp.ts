import { s, type Act } from '../acting'
import { actor } from '../draw'
import { STAND, blend, clamp, ease, mix } from '../pose'

export const handUp: Act = {
  cast: ['runner', 'winger'],
  make: (a, b) => {
    const grab = (k: number) => [mix(12, 2, k), mix(-84, -122, k)] as const
    const rise = (c: number) => ease(clamp((c - 0.9) / 0.6))
    const down = s({ lean: -14, tn: 70, kn: 92, tf: 96, kf: 104, sf: -34, ef: 6, hd: 0 })
    const mid = s({ lean: 22, tn: 36, kn: 62, tf: 20, kf: 56, sf: -20, ef: 40, hd: -10 })
    const up = s({ lean: 4, sf: 20, ef: 30, hd: -4 }, STAND)
    const [xa, xb] = [-38, 52]
    return {
      view: [-140, -250, 280, 262],
      seconds: 2.4,
      poster: 0.8,
      stays: 1.9,
      layers: [
        actor({
          who: b!,
          x: xb,
          flip: true,
          open: true,
          pose: (c) => {
            const k = rise(c)
            const [x, y] = grab(k)
            const q = k < 0.5 ? blend(down, mid, k * 2) : blend(mid, up, k * 2 - 1)
            return { ...q, gn: 1, nx: (xb - x) / b!.tall, ny: y / b!.tall }
          },
        }),
        actor({
          who: a!,
          x: xa,
          open: true,
          pose: (c) => {
            const k = rise(c)
            const [x, y] = grab(k)
            return {
              ...blend(
                s({ lean: 30, tn: 34, kn: 40, tf: -20, kf: 26, af: 20, sf: -30, ef: 40, hd: -8 }),
                s({ lean: 0, sf: 24, ef: 30 }, STAND),
                k,
              ),
              gn: 1,
              nx: (x - xa) / a!.tall,
              ny: y / a!.tall,
            }
          },
        }),
      ],
    }
  },
}
