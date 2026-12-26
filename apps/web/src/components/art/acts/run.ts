import { solo, type Act } from '../acting'
import { run as stride } from '../pose'
import { push } from './push'

const { PI } = Math

/** Up the pitch, without a ball; on wheels it is a push. */
export const run: Act = {
  cast: ['winger'],
  make: (w) =>
    w!.chair
      ? push.make(w!)
      : solo(
          w!,
          0.84,
          0.03,
          { pose: (c) => stride((c / 0.84) * 2 * PI) },
          { loop: true, view: [-100, -230, 200, 242] },
        ),
}
