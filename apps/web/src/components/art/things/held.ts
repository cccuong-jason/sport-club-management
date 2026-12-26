import { p } from './markup'

/** Held in a hand. */
export const HELD = {
  racket:
    p('s-ink', 'M0 -5V40') +
    p('s-sun', 'M-13 53L-9 43H9L13 53V67L8 76H-8L-13 67Z') +
    p('s-white thin', 'M-7 45V74M0 43V76M7 45V74M-12 52H12M-13 60H13M-12 68H12'),
  paddle:
    p('s-ink fat', 'M0 -6V16') +
    p('f-tomato', 'M-14 24L-7 14H7L14 24V48L7 56H-7L-14 48Z') +
    p('sh', 'M-14 24L-7 14L-2 56H-7L-14 48Z'),
  round:
    p('s-ink fat', 'M0 -6V24') +
    p('s-sun', 'M-17 40L-10 26H10L17 40V56L10 68H-10L-17 56Z') +
    p('s-white thin', 'M-10 28V66M-3 26V68M4 26V68M11 28V66M-16 38H16M-17 47H17M-16 56H16'),
  bat:
    p('s-ink fat', 'M0 -6V10') +
    p('f-tomato', 'M-13 18L-6 9H6L13 18V28L6 37H-6L-13 28Z') +
    p('sh', 'M-13 18L-6 9L-1 37H-6L-13 28Z'),
  phone:
    p('f-deep', 'M-9 -14H9V20H-9Z') +
    p('f-sky', 'M-6.5 -10H6.5V16H-6.5Z') +
    p('li', 'M-6.5 -10H5L-6.5 10Z'),
  /** Held round the middle, the spout down. */
  bottle:
    p('f-blue', 'M-9 -20H9L10 14L5 22H-5L-10 14Z') +
    p('li', 'M2 -20H9L10 14L5 22Z') +
    p('f-cream', 'M-9.4 -8H9.4L9.8 6H-9.8Z') +
    p('f-tomato', 'M-5 22H5V28H-5ZM-3 28H3V33H-3Z'),
  tea: `<g transform="scale(1.45)">${p('f-white', 'M-7.6 -10H7.6L10 15H-10Z') + p('f-tea', 'M-7 -8H7L8.6 9H-8.6Z') + p('li', 'M-5 0L1 1L0 7L-6 6ZM2 -6L7 -5L6 1L1 0Z') + p('s-tomato mid', 'M3 9L8 26')}</g>`,
  /** Between two fingers: a round chamber, a short mouthpiece back to the lips, at -17 -6. */
  whistle:
    p('f-tomato', 'M-17 -10H6C13 -10 16 -5 16 1C16 7 11 11 5 11C-1 11 -5 7 -6 0L-17 -2Z') +
    p('sh', 'M-6 0H16C16 7 11 11 5 11C-1 11 -5 7 -6 0Z') +
    p('f-deep', 'M-7 -10H0L-2 -5H-6Z') +
    p('f-cream', 'M2 -1H8V5H2Z'),
  finger: p('a-skin f', 'M-1 6H5L5 21H0Z'),
} as const
export type HeldThing = keyof typeof HELD

/** On a back: a racket bag, hung from the shoulder; 0 0 is between the shoulder blades. */
export const RACKET_BAG =
  p('f-plum', 'M-16 -40L-6 -46L6 -22L12 34L4 46H-12L-20 32L-20 -14Z') +
  p('sh', 'M-20 -14L-10 -6L-4 46H-12L-20 32Z') +
  p('s-sun mid', 'M-15 -20L8 -16M-19 6L10 10')
