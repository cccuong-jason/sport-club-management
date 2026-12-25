import { enact } from '../acting'
import { phone as phoneAct } from '../acts/phone'
import { signalLow as signalLowAct } from '../acts/signalLow'
import { moving, put, type Picture } from '../draw'
import { FLOOR, K, panel, scene, thing } from '../scene'
import { motorbike } from '../things/motorbike'

const { PI, sin } = Math

/** Where are you? A stop by the road, the phone out. */
export const locating = (): Picture =>
  scene(phoneAct, [
    panel('volleyball', 'M20 206H70M120 206H170M220 206H270M320 206H346'),
    thing(motorbike, 214, 0.9),
    moving(
      '<path class="f-tomato" d="M0 0L-22 -34V-52L-9 -66H9L22 -52V-34Z"/><path class="sh" d="M0 0L-22 -34V-52L-9 -66L-4 -66Z"/><path class="f-cream" d="M-8 -52H8V-36H-8Z"/>',
      (c) => ({
        t: `translate(306 ${(150 - 7 * Math.abs(sin((c / 1.5) * PI))).toFixed(1)}) scale(.9)`,
      }),
    ),
    ...put(enact(signalLowAct), 104, FLOOR, K),
  ])
