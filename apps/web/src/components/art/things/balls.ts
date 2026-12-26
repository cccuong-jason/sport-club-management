import { polar, FIVE, p, ring } from './markup'

/** Balls, centred, about 13 in radius: a shaded side low on the left. */
export const shade = (r: number) =>
  p(
    'sh',
    `M${polar(2.5, r)}A${r} ${r} 0 0 0 ${polar(0.55, r)}A${(r * 1.25).toFixed(1)} ${(r * 1.25).toFixed(1)} 0 0 1 ${polar(2.5, r)}Z`,
  )

export const BALLS = {
  football:
    p('f-white', ring(0, 0, 13)) +
    p(
      'f-ink',
      `M${FIVE.map((a) => polar(a, 5.5)).join('L')}Z${FIVE.map((a) => `M${polar(a - 0.32, 13)}L${polar(a, 9.1)}L${polar(a + 0.32, 13)}Z`).join('')}`,
    ) +
    p('s-ink thin', FIVE.map((a) => `M${polar(a, 5.2)}L${polar(a, 9.8)}`).join('')) +
    shade(13),
  basketball:
    p('f-orange', ring(0, 0, 15)) +
    p('s-ink thin', 'M-15 0H15M0 -15V15M-10.8 -10.5Q0 0 -10.8 10.5M10.8 -10.5Q0 0 10.8 10.5') +
    shade(15),
  volleyball:
    p('f-white', ring(0, 0, 14)) +
    p('f-sky', 'M0 0L0 -14A14 14 0 0 1 12.1 7Z') +
    p('f-sun', 'M0 0L12.1 7A14 14 0 0 1 -12.1 7Z') +
    p('s-ink thin', 'M0 0L0 -14M0 0L12.1 7M0 0L-12.1 7') +
    shade(14),
  shuttle:
    p('f-white', 'M3 -5L-20 -11V11L3 5Z') +
    p('sh', 'M3 1L-20 3V11L3 5Z') +
    p('s-grey thin', 'M3 -2L-20 -5M-11 -8.5V8.5') +
    p('f-tomato', 'M2 -6H7L12 -3V3L7 6H2Z'),
  pickle:
    p('f-lime', ring(0, 0, 10)) +
    p(
      'f-ink',
      [
        [-4, -4],
        [3, -5],
        [5, 2],
        [-2, 4],
        [0, -0.5],
      ]
        .map(([x, y]) => ring(x!, y!, 1.3))
        .join(''),
    ) +
    shade(10),
  tennis:
    p('f-lime', ring(0, 0, 9.5)) +
    p('s-white thin', 'M-7.5 -5.6Q0 0 -7.5 5.6M7.5 -5.6Q0 0 7.5 5.6') +
    shade(9.5),
  small: p('f-white', ring(0, 0, 6)) + shade(6),
} as const
export type Ball = keyof typeof BALLS
/** For a ball that turns on the spot: the pattern alone, and the shade that does not turn with it. */
export const FOOTBALL = { turns: BALLS.football.replace(shade(13), ''), shade: shade(13) }
