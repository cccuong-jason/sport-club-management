import { p, NET } from './markup'

export const goal = {
  w: 230,
  m:
    p(
      's-white thin',
      'M-96 -98L-72 -86M-96 -80L-72 -70M-96 -60L-72 -53M-96 -40L-72 -36M-96 -20L-72 -18' +
        NET(-72, 84, -88, -8, 13),
    ) +
    p('s-white fat', 'M-100 0V-104H100V0') +
    p('s-grey', 'M-98 -102L-72 -88H84L98 -102M-72 -88V-8H84V-88'),
}
