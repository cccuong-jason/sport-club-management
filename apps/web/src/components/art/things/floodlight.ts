import { p } from './markup'

export const floodlight = {
  w: 120,
  m:
    p('f-ink', 'M-5 0L-3 -170H5L7 0Z') +
    p('sh', 'M-5 0L-3 -170H0L0 0Z') +
    p('f-deep', 'M-16 -4H18V0H-16Z') +
    `<g transform="translate(0 -190) rotate(-8)">${p('f-ink', 'M-50 -26H50V26H-50Z') + p('f-cream', 'M-44 -20H-18V-2H-44ZM-13 -20H13V-2H-13ZM18 -20H44V-2H18ZM-44 3H-18V21H-44ZM-13 3H13V21H-13ZM18 3H44V21H18Z') + p('f-sun', 'M-44 -2H-18L-18 -14ZM-13 -2H13V-14ZM18 -2H44V-14ZM-44 21H-18V9ZM-13 21H13V9ZM18 21H44V9Z')}</g>`,
}
