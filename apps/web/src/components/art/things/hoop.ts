import { p } from './markup'

export const hoop = {
  w: 120,
  m:
    p('f-ink', 'M22 0V-150H32V0Z') +
    p('f-white', 'M-40 -190H46V-126H-40Z') +
    p('sh', 'M20 -190H46V-126H-10Z') +
    p('s-tomato', 'M-18 -166H18V-140H-18Z') +
    p('s-tomato fat', 'M-42 -132H10') +
    p(
      's-white mid',
      'M-40 -130L-30 -94M8 -130L-2 -94M-28 -130L-12 -94M-6 -130L-22 -94M-32 -110H0',
    ) +
    p('f-deep', 'M0 -6H54V0H0Z'),
}
