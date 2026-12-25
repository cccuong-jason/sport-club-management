import { s, ball, solo, keys, CHAIR, type Act } from '../acting'
import { figure } from '../body'
import { clamp, ease, far, mix, near } from '../pose'

const { PI, sin } = Math

/** The ring `shoot` aims at, from where the shooter sits. */
const RIM = [176, -160] as const

/** From the chair: the ball goes up from the far hand and down through a ring at RIM. */
export const shoot: Act = {
  cast: ['guard'],
  make: (w) => {
    const hold = s({ lean: 6, ...near(38, -146), ...far(48, -148), hd: -6 }, CHAIR)
    const free = s({ lean: 4, gn: 0, sn: 58, en: 46, gf: 0, sf: 152, ef: 6, hd: -20 }, CHAIR)
    const loose = s({ lean: 6, gn: 0, sn: 44, en: 48, gf: 0, sf: 136, ef: 18, hd: -18 }, CHAIR)
    const { handFar } = figure(w!, free).joints
    const up = ((free.sf + free.ef) * PI) / 180
    const from = [handFar[0] + sin(up) * 24, handFar[1] + Math.cos(up) * 24] as const
    const [rx, ry] = [RIM[0] / w!.tall, RIM[1] / w!.tall]
    return solo(
      w!,
      2.7,
      0.56,
      {
        pose: keys([0, hold], [0.2, hold], [0.5, free], [1.5, loose], [2.4, hold]),
        open: true,
      },
      {
        view: [-90, -300, 300, 312],
        after: (a) => [
          ball(a, 'basketball', (c, j) => {
            const held = [
              (j.hand[0] + j.handFar[0]) / 2 + 12,
              (j.hand[1] + j.handFar[1]) / 2 - 12,
            ] as const
            if (c < 0.5) {
              const k = ease(clamp((c - 0.2) / 0.3))
              return { at: [mix(held[0], from[0], k), mix(held[1], from[1], k)] }
            }
            const k = clamp((c - 0.5) / 0.75)
            const f = clamp((c - 1.25) / 0.35)
            if (k < 1)
              return {
                at: [mix(from[0], rx, k), mix(from[1], ry, k) - 198 * k * (1 - k)],
                turn: k * -260,
              }
            // Through the net, down and gone; the next one is in the hands when the arms are back.
            if (c < 2.2) return { at: [rx, ry + 130 * f * f], show: clamp((1 - f) * 3) }
            return { at: held, show: clamp((c - 2.25) * 5) }
          }),
        ],
      },
    )
  },
}
