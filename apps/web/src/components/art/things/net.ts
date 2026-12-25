import { p, NET } from './markup'

export const net = {
  w: 200,
  m:
    p('s-white thin', NET(-88, 88, -84, -36, 11)) +
    p('f-white', 'M-90 -92H90V-82H-90Z') +
    p('f-tomato', 'M-98 -96L-88 -100V0H-98ZM88 -96L98 -100V0H88Z') +
    p('sh', 'M-98 -96L-94 -98V0H-98ZM88 -96L92 -98V0H88Z') +
    p('f-deep', 'M-108 -4H-78V0H-108ZM78 -4H108V0H78Z'),
}
