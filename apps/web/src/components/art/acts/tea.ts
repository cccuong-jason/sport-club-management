import { s, SIT, type Act } from '../acting'
import { type Person } from '../body'
import { actor, still, type Actor } from '../draw'
import { keyed, near } from '../pose'
import { HELD } from '../things/held'
import { stool } from '../things/stool'
import { tea as glasses } from '../things/tea'

export const tea: Act = {
  cast: ['friend', 'veteran'],
  make: (a, b) => {
    const sip = (w: Person, x: number, flip: boolean, at: number): Actor => {
      const low = s({ ...near(52, -96), wn: 184, sf: 34, ef: 40 }, SIT)
      const up = s({ ...near(46, -138), wn: 226, hd: -14 }, low)
      return {
        who: w,
        x,
        flip,
        held: { near: HELD.tea },
        pose: (c) =>
          keyed((c + at) % 4, [
            [0, low],
            [0.8, up],
            [1.8, up],
            [2.6, low],
          ]),
      }
    }
    return {
      view: [-190, -200, 380, 212],
      seconds: 4,
      poster: 1,
      loop: true,
      layers: [
        still(stool.m, 'translate(-104 0) scale(1.1)'),
        still(stool.m, 'translate(104 0) scale(1.1)'),
        still(glasses.m),
        actor(sip(a!, -104, false, 0)),
        actor(sip(b!, 104, true, 2.1)),
      ],
    }
  },
}
