import { p } from './markup'

export const boots = {
  w: 130,
  m:
    p('f-sun', 'M-54 -44L-30 -48L-22 -26L8 -14L14 -4V0H-56Z') +
    p('sh', 'M-54 -44L-44 -46L-40 -12L14 -4V0H-56Z') +
    p('s-cream mid', 'M-28 -40L-20 -44M-25 -33L-16 -37M-20 -26L-10 -30') +
    p('f-deep', 'M-57 0H15V5H9L7 9H1L-1 5H-37L-39 9H-45L-47 5H-53Z') +
    `<g transform="translate(52 0) rotate(-8) scale(.94)">${p('f-tomato', 'M-36 -46L-10 -50L-2 -28L28 -14L34 -4V0H-38Z') + p('sh', 'M-36 -46L-26 -48L-22 -12L34 -4V0H-38Z') + p('s-cream mid', 'M-8 -42L0 -46M-5 -35L4 -39M0 -28L10 -32') + p('f-deep', 'M-39 0H35V5H29L27 9H21L19 5H-19L-21 9H-27L-29 5H-35Z')}</g>`,
}
