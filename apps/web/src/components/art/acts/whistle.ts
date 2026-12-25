import { s, solo, keys, swing, toLips, WHISTLING, type Act } from '../acting'
import { moving } from '../draw'
import { STAND, far } from '../pose'
import { HELD } from '../things/held'

export const whistle: Act = {
  cast: ['referee'],
  make: (w) => {
    const blow = toLips(w!, WHISTLING, 17, 6)
    return solo(
      w!,
      2.2,
      0.8,
      {
        pose: keys(
          [0, s({ ...far(46, -128) }, STAND)],
          [0.45, blow],
          [0.9, s({ sn: -92 }, blow)],
          [1.4, blow],
          [2, s({ ...far(46, -128) }, STAND)],
        ),
        held: { far: HELD.whistle },
        open: true,
      },
      {
        view: [-110, -250, 220, 262],
        after: (a) => [
          // The sound, for as long as the whistle is at the lips.
          moving('<path class="s-tomato mid" d="M0 -12L12 -20M3 0H18M0 12L12 20"/>', (c) => {
            const [x, y] = a.scene([blow.fx + 24, blow.fy], c)
            return {
              t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(1 + 0.12 * swing(c, 0.3)).toFixed(2)})`,
              o: c > 0.45 && c < 1.4 ? 1 : 0,
            }
          }),
        ],
      },
    )
  },
}
