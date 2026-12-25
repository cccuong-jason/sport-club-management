import { p } from './markup'

export const cones = {
  w: 130,
  m: [-44, 2, 46]
    .map(
      (x, i) =>
        `<g transform="translate(${x} ${i === 1 ? 6 : 0})">${p('f-tomato', 'M-6 -40H6L15 -4H-15Z') + p('sh', 'M-6 -40H-1L-4 -4H-15Z') + p('f-cream', 'M-9.4 -26H9.4L11.8 -16H-11.8Z') + p('f-deep', 'M-22 -4H22V1H-22Z')}</g>`,
    )
    .join(''),
}
