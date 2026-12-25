import { p } from './markup'

/** A motorbike half helmet, its strap hanging open. */
export const helmet = {
  w: 110,
  m:
    p('s-ink mid', 'M-34 -20L-16 -8L-8 -24M-16 -8L0 -1L22 -4L32 -28') +
    p('f-skydark', 'M42 -44C56 -42 64 -34 68 -26L42 -27Z') +
    p('f-sky', 'M-46 -18C-54 -62 -30 -90 4 -90C36 -90 52 -66 47 -30Z') +
    p('f-cream', 'M-47.6 -36C-34 -46 26 -54 47.6 -50L47.6 -39C26 -43 -30 -34 -46.6 -25Z') +
    p('li', 'M-14 -87C18 -93 48 -76 48 -36C36 -62 14 -78 -14 -88Z') +
    p('s-ink', 'M-46 -17L47 -29') +
    p('f-tomato', 'M4 -5L14 -7L15 -1L5 1Z'),
}
