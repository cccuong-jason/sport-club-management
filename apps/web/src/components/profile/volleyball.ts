import { p, ring } from '@/components/art/things/markup'

/** From one seam to the next: a panel that bends round the ball, its far half in shade. */
const panel = (colour: string, turn: number) =>
  `<g transform="rotate(${turn})">${
    p(colour, 'M0 0C.4 -4.8 2.9 -9.2 7.6 -11.8A14 14 0 0 1 14 .1C9 -1.5 4.1 -1.6 0 0Z') +
    p('sh', 'M0 0C3 -3 7.2 -5.3 12.7 -5.9A14 14 0 0 1 14 .1C9 -1.5 4.1 -1.6 0 0Z') +
    p('s-ink seam', 'M0 0C.4 -4.8 2.9 -9.2 7.6 -11.8') +
    p('s-ink seam-thin', 'M1.1 -2.9C3 -6.2 6 -8.5 10.2 -9.6M2.3 -2.3C5 -4.6 8.4 -6.1 12.5 -6.4')
  }</g>`

/**
 * The white volleyball of the position drawings (public/positions), 14 in radius. The one in
 * things/balls has three flat sectors, which is enough only for a ball in flight.
 */
export const VOLLEYBALL =
  p('f-white', ring(0, 0, 14)) +
  panel('f-sky', 0) +
  panel('f-sun', 120) +
  panel('f-cream', 240) +
  p('s-ink seam', ring(0, 0, 13.6))
