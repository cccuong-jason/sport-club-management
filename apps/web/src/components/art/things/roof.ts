import { p } from './markup'

/** A covered court: the roof on its posts. */
export const roof = {
  w: 170,
  m:
    p('f-ink', 'M-66 -58H-56V0H-66ZM56 -58H66V0H56Z') +
    p('f-tomato', 'M-84 -56L-50 -96H50L84 -56Z') +
    p('sh', 'M-84 -56L-76 -66H76L84 -56Z') +
    p('f-cream', 'M-20 -96H-2L-14 -56H-38ZM34 -96H50L60 -84L68 -56H46Z'),
}
