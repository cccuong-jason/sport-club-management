import { solo, type Act } from '../acting'
import { moving } from '../draw'
import { far, near, run } from '../pose'
import { bag } from '../things/bag'

const { PI } = Math

export const shelter: Act = {
  cast: ['winger'],
  make: (w) =>
    solo(
      w!,
      0.84,
      0.03,
      {
        pose: (c) =>
          run((c / 0.84) * 2 * PI, { ...near(6, -236), ...far(40, -232), lean: 16, hd: -6 }),
      },
      {
        loop: true,
        view: [-110, -280, 220, 292],
        after: (a) => [
          moving(`<g transform="scale(.82)">${bag.m}</g>`, (c) => {
            const j = a.last.joints!
            const [x, y] = a.scene(
              [(j.hand[0] + j.handFar[0]) / 2 - 4, (j.hand[1] + j.handFar[1]) / 2 + 4],
              c,
            )
            return { t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(5)` }
          }),
        ],
      },
    ),
}
