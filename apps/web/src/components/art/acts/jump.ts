import { solo, hopping, type Act } from '../acting'

export const jump: Act = {
  cast: ['centre'],
  make: (w) =>
    solo(
      w!,
      0.9,
      0.36,
      { pose: hopping(0.9, { lean: -2, sn: 196, en: 4, sf: 158, ef: 10 }, 0, 24) },
      { loop: true, view: [-100, -300, 200, 312] },
    ),
}
