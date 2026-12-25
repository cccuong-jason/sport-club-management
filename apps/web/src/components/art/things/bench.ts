import { p } from './markup'

export const bench = {
  w: 220,
  m:
    p('f-ink', 'M-88 -40H-78V0H-88ZM78 -40H88V0H78Z') +
    p('f-wood', 'M-104 -50H104L100 -38H-100Z') +
    p('sh', 'M-101 -42H101L100 -38H-100Z'),
}
