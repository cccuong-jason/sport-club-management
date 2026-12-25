import { solo, swing, SIT, type Act } from '../acting'
import { clamp } from '../pose'

const { PI, sin } = Math

export const sit: Act = {
  cast: ['runner'],
  make: (w) =>
    solo(
      w!,
      3,
      0,
      {
        pose: (c) => ({
          ...SIT,
          af: -12 * clamp(sin(c * PI * 4)) * (c < 1.5 ? 1 : 0),
          hd: -4 + 4 * swing(c, 3),
        }),
      },
      { loop: true },
    ),
}
