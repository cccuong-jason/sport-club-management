import { p } from './markup'
import { BALLS } from './balls'

export const ballbag = {
  w: 120,
  m:
    `<g transform="translate(-26 -26) scale(1.7)">${BALLS.football}</g><g transform="translate(20 -24) scale(1.6)">${BALLS.volleyball}</g><g transform="translate(-4 -62) scale(1.5)">${BALLS.basketball}</g>` +
    p(
      's-ink mid',
      'M-52 -20L-28 -92L2 -110L30 -88L50 -16M-52 -20L-30 2L-6 -18L20 2L50 -16M-46 -42L-22 -20L0 -44L24 -22L45 -38M-36 -68L-14 -44L6 -72L26 -46L38 -62M-28 -92L-6 -70L14 -92',
    ) +
    p('s-sun', 'M2 -110L10 -128'),
}
