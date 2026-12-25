/*
 * The things of amateur sport, as markup in the figures' style: flat, cut, two tones. Classes take
 * their colours from styles/art.css. What a hand holds has the grip at 0 0 and runs down the forearm
 * (+y); everything else stands on y = 0.
 */

const { cos, sin, PI } = Math
const polar = (a: number, r: number) => `${(cos(a) * r).toFixed(1)} ${(sin(a) * r).toFixed(1)}`
const FIVE = [0, 1, 2, 3, 4].map((i) => -PI / 2 + i * PI * 0.4)
const p = (c: string, d: string) => `<path class="${c}" d="${d}"/>`
const ring = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`

/** Balls, centred, about 13 in radius: a shaded side low on the left. */
const shade = (r: number) =>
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

const NET = (x0: number, x1: number, y0: number, y1: number, step = 11) => {
  let d = ''
  for (let x = x0; x <= x1 + 0.1; x += step) d += `M${x.toFixed(0)} ${y0}V${y1}`
  for (let y = y0; y <= y1 + 0.1; y += step) d += `M${x0} ${y.toFixed(0)}H${x1}`
  return d
}

/** What can stand alone and tell a small story; on y = 0. `w` is how much room it takes. */
export const THINGS = {
  whistle: {
    w: 96,
    m:
      p('s-sun', 'M-34 -44L-46 -70L-20 -84L12 -72') +
      p('f-tomato', 'M-38 -52H46V-32H14L8 -8L-6 0H-26L-42 -14V-40Z') +
      p('sh', 'M-42 -26L14 -32L8 -8L-6 0H-26L-42 -14Z') +
      p('li', 'M-38 -52H46V-46H-40Z') +
      p('f-deep', 'M-4 -46H12V-34H0Z') +
      p('f-cream', 'M-26 -26L-16 -30L-8 -22L-12 -12L-24 -12Z'),
  },
  boots: {
    w: 130,
    m:
      p('f-sun', 'M-54 -44L-30 -48L-22 -26L8 -14L14 -4V0H-56Z') +
      p('sh', 'M-54 -44L-44 -46L-40 -12L14 -4V0H-56Z') +
      p('s-cream mid', 'M-28 -40L-20 -44M-25 -33L-16 -37M-20 -26L-10 -30') +
      p('f-deep', 'M-57 0H15V5H9L7 9H1L-1 5H-37L-39 9H-45L-47 5H-53Z') +
      `<g transform="translate(52 0) rotate(-8) scale(.94)">${p('f-tomato', 'M-36 -46L-10 -50L-2 -28L28 -14L34 -4V0H-38Z') + p('sh', 'M-36 -46L-26 -48L-22 -12L34 -4V0H-38Z') + p('s-cream mid', 'M-8 -42L0 -46M-5 -35L4 -39M0 -28L10 -32') + p('f-deep', 'M-39 0H35V5H29L27 9H21L19 5H-19L-21 9H-27L-29 5H-35Z')}</g>`,
  },
  bottle: {
    w: 50,
    m:
      p('f-sky', 'M-16 0L-18 -52L-8 -68H8L18 -52L16 0Z') +
      p('sh', 'M-16 0L-18 -52L-8 -68H-3L-6 0Z') +
      p('f-white', 'M-17.4 -40H17.4L16.8 -18H-16.8Z') +
      p('f-tomato', 'M-17 -33L17 -37V-31L-17 -27ZM-8 -80H8V-68H-8Z'),
  },
  bag: {
    w: 140,
    m:
      p('s-ink fat', 'M-36 -44L-22 -76H24L38 -46') +
      p('f-tomato', 'M-66 -40L-52 -52H52L68 -36L64 0H-64Z') +
      p('sh', 'M-67 -26L-10 -20L67 -26L64 0H-64Z') +
      p('f-cream', 'M-34 -52H-20L-24 0H-38ZM24 -52H38L38 0H24Z') +
      p('s-ink mid', 'M-52 -40H54'),
  },
  ballbag: {
    w: 120,
    m:
      `<g transform="translate(-26 -26) scale(1.7)">${BALLS.football}</g><g transform="translate(20 -24) scale(1.6)">${BALLS.volleyball}</g><g transform="translate(-4 -62) scale(1.5)">${BALLS.basketball}</g>` +
      p(
        's-ink mid',
        'M-52 -20L-28 -92L2 -110L30 -88L50 -16M-52 -20L-30 2L-6 -18L20 2L50 -16M-46 -42L-22 -20L0 -44L24 -22L45 -38M-36 -68L-14 -44L6 -72L26 -46L38 -62M-28 -92L-6 -70L14 -92',
      ) +
      p('s-sun', 'M2 -110L10 -128'),
  },
  net: {
    w: 200,
    m:
      p('s-white thin', NET(-88, 88, -84, -36, 11)) +
      p('f-white', 'M-90 -92H90V-82H-90Z') +
      p('f-tomato', 'M-98 -96L-88 -100V0H-98ZM88 -96L98 -100V0H88Z') +
      p('sh', 'M-98 -96L-94 -98V0H-98ZM88 -96L92 -98V0H88Z') +
      p('f-deep', 'M-108 -4H-78V0H-108ZM78 -4H108V0H78Z'),
  },
  goal: {
    w: 230,
    m:
      p(
        's-white thin',
        'M-96 -98L-72 -86M-96 -80L-72 -70M-96 -60L-72 -53M-96 -40L-72 -36M-96 -20L-72 -18' +
          NET(-72, 84, -88, -8, 13),
      ) +
      p('s-white fat', 'M-100 0V-104H100V0') +
      p('s-grey', 'M-98 -102L-72 -88H84L98 -102M-72 -88V-8H84V-88'),
  },
  hoop: {
    w: 120,
    m:
      p('f-ink', 'M22 0V-150H32V0Z') +
      p('f-white', 'M-40 -190H46V-126H-40Z') +
      p('sh', 'M20 -190H46V-126H-10Z') +
      p('s-tomato', 'M-18 -166H18V-140H-18Z') +
      p('s-tomato fat', 'M-42 -132H10') +
      p(
        's-white mid',
        'M-40 -130L-30 -94M8 -130L-2 -94M-28 -130L-12 -94M-6 -130L-22 -94M-32 -110H0',
      ) +
      p('f-deep', 'M0 -6H54V0H0Z'),
  },
  scoreboard: {
    w: 170,
    m:
      p('f-deep', 'M-52 -22H-44V0H-52ZM44 -22H52V0H44Z') +
      p('f-ink', 'M-80 -104L-72 -112H80V-20H-80Z') +
      p('f-pitch', 'M-70 -98H-6V-34H-70ZM6 -98H70V-34H6Z') +
      p('sh', 'M-70 -66H-6V-34H-70ZM6 -66H70V-34H6Z') +
      p('f-cream', 'M-52 -70H-24V-62H-52ZM24 -70H52V-62H24Z') +
      p('f-sun', 'M-4 -76H4V-68H-4ZM-4 -60H4V-52H-4Z'),
  },
  cones: {
    w: 130,
    m: [-44, 2, 46]
      .map(
        (x, i) =>
          `<g transform="translate(${x} ${i === 1 ? 6 : 0})">${p('f-tomato', 'M-6 -40H6L15 -4H-15Z') + p('sh', 'M-6 -40H-1L-4 -4H-15Z') + p('f-cream', 'M-9.4 -26H9.4L11.8 -16H-11.8Z') + p('f-deep', 'M-22 -4H22V1H-22Z')}</g>`,
      )
      .join(''),
  },
  /** A motorbike half helmet, its strap hanging open. */
  helmet: {
    w: 110,
    m:
      p('s-ink mid', 'M-34 -20L-16 -8L-8 -24M-16 -8L0 -1L22 -4L32 -28') +
      p('f-skydark', 'M42 -44C56 -42 64 -34 68 -26L42 -27Z') +
      p('f-sky', 'M-46 -18C-54 -62 -30 -90 4 -90C36 -90 52 -66 47 -30Z') +
      p('f-cream', 'M-47.6 -36C-34 -46 26 -54 47.6 -50L47.6 -39C26 -43 -30 -34 -46.6 -25Z') +
      p('li', 'M-14 -87C18 -93 48 -76 48 -36C36 -62 14 -78 -14 -88Z') +
      p('s-ink', 'M-46 -17L47 -29') +
      p('f-tomato', 'M4 -5L14 -7L15 -1L5 1Z'),
  },
  floodlight: {
    w: 120,
    m:
      p('f-ink', 'M-5 0L-3 -170H5L7 0Z') +
      p('sh', 'M-5 0L-3 -170H0L0 0Z') +
      p('f-deep', 'M-16 -4H18V0H-16Z') +
      `<g transform="translate(0 -190) rotate(-8)">${p('f-ink', 'M-50 -26H50V26H-50Z') + p('f-cream', 'M-44 -20H-18V-2H-44ZM-13 -20H13V-2H-13ZM18 -20H44V-2H18ZM-44 3H-18V21H-44ZM-13 3H13V21H-13ZM18 3H44V21H18Z') + p('f-sun', 'M-44 -2H-18L-18 -14ZM-13 -2H13V-14ZM18 -2H44V-14ZM-44 21H-18V9ZM-13 21H13V9ZM18 21H44V9Z')}</g>`,
  },
  bench: {
    w: 220,
    m:
      p('f-ink', 'M-88 -40H-78V0H-88ZM78 -40H88V0H78Z') +
      p('f-wood', 'M-104 -50H104L100 -38H-100Z') +
      p('sh', 'M-101 -42H101L100 -38H-100Z'),
  },
  stool: {
    w: 60,
    m:
      p('f-blue', 'M-20 -40H20L27 0H18L14 -24H-14L-18 0H-27Z') +
      p('sh', 'M-20 -40H-12L-18 0H-27ZM-14 -24H14L13 -31H-13Z') +
      p('f-sky', 'M-22 -44H22V-38H-22Z'),
  },
  tea: {
    w: 70,
    m:
      p('f-tomato', 'M-26 -34H26L33 0H24L20 -20H-20L-24 0H-33Z') +
      p('f-sun', 'M-29 -40H29V-34H-29Z') +
      `<g transform="translate(-9 -54)">${p('f-white', 'M-10.5 -17H10.5L8 16H-8Z') + p('f-tea', 'M-9 -11H9L7 14H-7Z') + p('li', 'M-5 -3L1 -2L0 4L-6 3Z') + p('s-tomato mid', 'M2 -12L7 -30')}</g><g transform="translate(14 -50) scale(.8)">${p('f-white', 'M-10.5 -17H10.5L8 16H-8Z') + p('f-tea', 'M-9 -11H9L7 14H-7Z') + p('li', 'M-5 -3L1 -2L0 4L-6 3Z')}</g>`,
  },
  rackets: {
    w: 120,
    m: `<g transform="translate(-34 0) rotate(152)">${p('s-ink', 'M0 0V52') + p('s-sun', 'M-15 68L-10 55H10L15 68V86L9 97H-9L-15 86Z') + p('s-white thin', 'M-8 57V95M0 55V97M8 57V95M-14 66H14M-15 75H15M-14 85H14')}</g><g transform="translate(36 0) rotate(-150)">${p('s-ink fat', 'M0 0V26') + p('f-tomato', 'M-20 40L-10 26H10L20 40V74L10 85H-10L-20 74Z') + p('sh', 'M-20 40L-10 26L-2 85H-10L-20 74Z')}</g><g transform="translate(2 -10)">${BALLS.pickle}</g>`,
  },
  motorbike: {
    w: 210,
    m:
      p('s-ink fat', `${ring(-62, -26, 22)}${ring(66, -26, 22)}`) +
      p('f-grey', `${ring(-62, -26, 8)}${ring(66, -26, 8)}`) +
      p(
        'f-tomato',
        'M-88 -58L-66 -66H-16L-4 -34H22L42 -86H56L62 -52L46 -22L30 -14H-22L-36 -44L-84 -46Z',
      ) +
      p('sh', 'M-36 -44L-20 -40L-6 -26H34L62 -52L46 -22L30 -14H-22Z') +
      p('f-ink', 'M-84 -74L-14 -76L-8 -64H-80Z') +
      p('s-ink', 'M50 -86L40 -104L26 -102M62 -50L68 -28') +
      p('f-sun', 'M52 -84L66 -80L64 -68L56 -66Z') +
      p('s-grey', 'M-50 -18H-96'),
  },
  board: {
    w: 120,
    m:
      p('f-wood', 'M-34 0L-40 -8L-26 -102H-18L-28 0ZM34 0L40 -8L26 -102H18L28 0Z') +
      p('f-blue', 'M-52 -112H52V-28H-52Z') +
      p('sh', 'M-52 -112H-8L-34 -28H-52Z') +
      p('s-cream mid', 'M-46 -106H46V-34H-46ZM0 -106V-34') +
      p('s-cream mid', ring(0, -70, 11)) +
      p('s-sun', 'M-32 -54L-18 -76L-10 -62M-10 -62L-20 -61M-10 -62L-9 -72') +
      p('f-tomato', `${ring(24, -82, 5)}${ring(30, -56, 5)}`),
  },
} as const satisfies Record<string, { w: number; m: string }>
export type Thing = keyof typeof THINGS
