import { moving, still, type Picture } from '../draw'
import { clamp } from '../pose'
import { FOOTBALL } from '../things/balls'

/** Loading: a ball rolls along the line. Nobody has to stand for the wait. */
export const loading = (): Picture => ({
  view: [-90, -84, 180, 96],
  seconds: 1.2,
  poster: 0,
  loop: true,
  layers: [
    ...[0, 1, 2, 3].map((i) =>
      // The ground goes back as far as the ball rolls: a fifth of its way round.
      moving('<path class="s-grey mid" d="M-9 2H9"/>', (c) => {
        const x = 68 - 34 * (i + c / 1.2)
        return { t: `translate(${x.toFixed(1)} 0)`, o: clamp(1.6 - Math.abs(x) / 44) }
      }),
    ),
    moving(FOOTBALL.turns, (c) => ({
      t: `translate(0 -27) scale(2.1) rotate(${((c / 1.2) * 72).toFixed(1)})`,
    })),
    still(FOOTBALL.shade, 'translate(0 -27) scale(2.1)'),
  ],
})
