import { p } from './markup'

export const tea = {
  w: 70,
  m:
    p('f-tomato', 'M-26 -34H26L33 0H24L20 -20H-20L-24 0H-33Z') +
    p('f-sun', 'M-29 -40H29V-34H-29Z') +
    `<g transform="translate(-9 -54)">${p('f-white', 'M-10.5 -17H10.5L8 16H-8Z') + p('f-tea', 'M-9 -11H9L7 14H-7Z') + p('li', 'M-5 -3L1 -2L0 4L-6 3Z') + p('s-tomato mid', 'M2 -12L7 -30')}</g><g transform="translate(14 -50) scale(.8)">${p('f-white', 'M-10.5 -17H10.5L8 16H-8Z') + p('f-tea', 'M-9 -11H9L7 14H-7Z') + p('li', 'M-5 -3L1 -2L0 4L-6 3Z')}</g>`,
}
