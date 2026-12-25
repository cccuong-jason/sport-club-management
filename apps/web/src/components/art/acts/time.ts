import { s, solo, swing, type Act } from '../acting'
import { moving } from '../draw'
import { clamp, far, near } from '../pose'

const { PI, sin } = Math

const HIP = { ...far(20, -112) }
const TIME = s({ lean: 6, tn: -10, kn: 6, tf: 16, kf: 12, ...near(40, -152), ...HIP, hd: 20 })

export const time: Act = {
  cast: ['organiser'],
  make: (w) =>
    solo(
      w!,
      2.4,
      0.4,
      {
        // The toe taps.
        pose: (c) => ({
          ...TIME,
          af: -14 * clamp(sin(c * PI * 5)) * (c % 2.4 < 1.6 ? 1 : 0),
          hd: 20 - 3 * swing(c, 2.4),
        }),
      },
      {
        loop: true,
        after: (a) => [
          moving(
            '<path class="f-sun" d="M-6 -4H7V8H-6Z"/><path class="f-deep" d="M-4 -6H5V10H-4Z"/><path class="s-cream thin" d="M.5 -2V2H4"/>',
            () => {
              const [x, y] = a.scene([32, -150], 0)
              return { t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(4)` }
            },
          ),
        ],
      },
    ),
}
