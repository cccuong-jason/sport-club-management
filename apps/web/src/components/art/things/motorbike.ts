import { p, ring } from './markup'

export const motorbike = {
  w: 210,
  m:
    p('s-ink fat', `${ring(-62, -26, 22)}${ring(66, -26, 22)}`) +
    p('f-grey', `${ring(-62, -26, 8)}${ring(66, -26, 8)}`) +
    p(
      'f-tomato',
      'M-88 -58L-66 -66H-16L-4 -34H22L42 -86H56L62 -52L46 -22L30 -14H-22L-36 -44L-84 -46Z',
    ) +
    p('sh', 'M-36 -44L-20 -40L-6 -26H34L62 -52L46 -22L30 -14H-22Z') +
    p('f-ink', 'M-84 -74L-14 -76L-8 -64H-80Z') +
    p('s-ink', 'M50 -86L40 -104L26 -102M62 -50L68 -28') +
    p('f-sun', 'M52 -84L66 -80L64 -68L56 -66Z') +
    p('s-grey', 'M-50 -18H-96'),
}
