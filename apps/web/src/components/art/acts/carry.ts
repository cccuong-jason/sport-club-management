import { type Act } from '../acting'
import { type Person } from '../body'
import { actor, moving, type Actor } from '../draw'
import { near, walk } from '../pose'

const { PI, sin } = Math

export const carry: Act = {
  cast: ['student', 'striker'],
  make: (a, b) => {
    const step = (x: number, w: Person, off: number): Actor => ({
      who: w,
      x,
      pose: (c) => ({
        ...walk((c / 1.1) * 2 * PI + off),
        ...near(-4 / w.tall, -98 / w.tall),
        sf: 40 * sin((c / 1.1) * 2 * PI + off),
        ef: 30,
      }),
    })
    return {
      view: [-190, -262, 380, 274],
      seconds: 1.1,
      poster: 0.1,
      loop: true,
      layers: [
        actor(step(-112, a!, 0)),
        actor(step(112, b!, 2)),
        moving(
          '<path class="s-ink mid" d="M-116 -98L-126 -74M-116 -98L-104 -74M108 -98L98 -74M108 -98L120 -74"/><path class="f-white" d="M-150 -76L-142 -84H140L148 -76V-54L140 -46H-142L-150 -54Z"/><path class="s-grey thin" d="M-138 -84L-112 -46M-112 -84L-86 -46M-86 -84L-60 -46M-60 -84L-34 -46M-34 -84L-8 -46M-8 -84L18 -46M18 -84L44 -46M44 -84L70 -46M70 -84L96 -46M96 -84L122 -46M-112 -84L-138 -46M-86 -84L-112 -46M-60 -84L-86 -46M-34 -84L-60 -46M-8 -84L-34 -46M18 -84L-8 -46M44 -84L18 -46M70 -84L44 -46M96 -84L70 -46M122 -84L96 -46"/><path class="sh" d="M-150 -62H148V-54L140 -46H-142L-150 -54Z"/><path class="f-tomato" d="M-130 -84H-122V-46H-130ZM-108 -84H-100V-46H-108ZM94 -84H102V-46H94ZM116 -84H124V-46H116Z"/>',
          (c) => ({
            t: `translate(0 ${(1.6 * sin((c / 1.1) * 4 * PI)).toFixed(1)})`,
          }),
        ),
      ],
    }
  },
}
