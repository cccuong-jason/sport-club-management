import { p } from './markup'
import { BALLS } from './balls'

export const rackets = {
  w: 120,
  m: `<g transform="translate(-34 0) rotate(152)">${p('s-ink', 'M0 0V52') + p('s-sun', 'M-15 68L-10 55H10L15 68V86L9 97H-9L-15 86Z') + p('s-white thin', 'M-8 57V95M0 55V97M8 57V95M-14 66H14M-15 75H15M-14 85H14')}</g><g transform="translate(36 0) rotate(-150)">${p('s-ink fat', 'M0 0V26') + p('f-tomato', 'M-20 40L-10 26H10L20 40V74L10 85H-10L-20 74Z') + p('sh', 'M-20 40L-10 26L-2 85H-10L-20 74Z')}</g><g transform="translate(2 -10)">${BALLS.pickle}</g>`,
}
