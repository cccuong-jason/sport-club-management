import { solo, type Act } from '../acting'
import { moving } from '../draw'
import { run } from '../pose'
import { RACKET_BAG } from '../things/held'

const { PI } = Math

export const late: Act = {
  cast: ['late'],
  make: (w) =>
    solo(
      w!,
      0.84,
      0.03,
      { pose: (c) => run((c / 0.84) * 2 * PI), held: { back: RACKET_BAG } },
      {
        loop: true,
        view: [-130, -230, 250, 242],
        before: [0, 1, 2].map((i) =>
          moving('<path class="s-grey" d="M0 0H-46"/>', (c) => ({
            t: `translate(${(-70 - ((c / 0.42 + i * 0.4) % 1) * 40).toFixed(1)} ${-160 + i * 44})`,
            o: 0.8,
          })),
        ),
      },
    ),
}
