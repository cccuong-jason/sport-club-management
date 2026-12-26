import { p, ring } from './markup'

export const board = {
  w: 120,
  m:
    p('f-wood', 'M-34 0L-40 -8L-26 -102H-18L-28 0ZM34 0L40 -8L26 -102H18L28 0Z') +
    p('f-blue', 'M-52 -112H52V-28H-52Z') +
    p('sh', 'M-52 -112H-8L-34 -28H-52Z') +
    p('s-cream mid', 'M-46 -106H46V-34H-46ZM0 -106V-34') +
    p('s-cream mid', ring(0, -70, 11)) +
    p('s-sun', 'M-32 -54L-18 -76L-10 -62M-10 -62L-20 -61M-10 -62L-9 -72') +
    p('f-tomato', `${ring(24, -82, 5)}${ring(30, -56, 5)}`),
}
