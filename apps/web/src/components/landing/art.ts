import type { FinderSport } from '@/lib/finder'
import type { CourtId } from '@/lib/courts'

/*
 * The landing's pictures and where things are in them (ADR 0081; files cut by design/landing/build.py). Each
 * scene is drawn twice, wide and tall. Numbers are in the picture's own units; CSS turns them into lengths
 * with `--u`, so the page stands before any code runs, and the effects read the same numbers.
 */

const file = (name: string) => `/landing/${name}.v1.webp`
const slug = (sport: string) => sport.replace('_', '-')

export const ballPicture = (sport: string) => file(`ball-${slug(sport)}`)
/** One turn of the ball in 16 pictures, 4 by 4. */
export const turnSheet = (sport: string, small: boolean) =>
  file(`turn-${slug(sport)}${small ? '-small' : ''}`)
/** The ball right before the eye. */
export const closePicture = (sport: string) => file(`close-${slug(sport)}`)
export const roomPicture = (form: Form) => file(`room-${form}-lit`)
/** The dark around the lamp's light; it is larger than any screen. */
export const ROOM_SHADE = file('room-shade')
export const cityPicture = (form: Form) => file(`city-${form}-dark`)
/** One lit court, cut out of the city with its brushed light. */
export const courtPicture = (form: Form, court: CourtId) => file(`court-${form}-${court}`)
export const shirtPicture = (form: Form, place: number) => file(`shirt-${form}-${place + 1}`)
export const shirtShade = (form: Form, place: number) => file(`shade-shirt-${form}-${place + 1}`)

/** Which picture a screen gets: an upright one that is not wide. In `em`, so large text counts as a small screen;
 * the same condition stands in styles/landing. */
export const TALL = '(max-width: 56.25em) and (max-aspect-ratio: 1)'
export type Form = 'wide' | 'tall'

type Shirt = {
  x: number
  y: number
  w: number
  h: number
  /** The hook it hangs on. */
  hook: readonly [number, number]
  /** The middle of the chest. */
  chest: readonly [number, number]
}
export type RoomForm = {
  w: number
  h: number
  /** Where the bench is, and a metre or so: balls are sized by it. */
  floor: number
  unit: number
  shirts: readonly [Shirt, Shirt, Shirt]
}

/** The middle shirt is the one that waits, with the question mark painted on. */
export const WAITING = 1
export const ROOM: Record<Form, RoomForm> = {
  wide: {
    w: 1920,
    h: 1080,
    floor: 886.5,
    unit: 240.4,
    shirts: [
      { x: 883, y: 313, w: 326, h: 435, hook: [1051, 326.3], chest: [1053.5, 545] },
      { x: 1307, y: 313, w: 348, h: 436, hook: [1483, 326.3], chest: [1497.5, 545] },
      { x: 1750, y: 313, w: 170, h: 435, hook: [1915.1, 326.3], chest: [1941.6, 545] },
    ],
  },
  tall: {
    w: 877.5,
    h: 1650,
    floor: 1322.5,
    unit: 226.6,
    shirts: [
      { x: 0, y: 779, w: 194, h: 411, hook: [34.4, 791.6], chest: [21.4, 997.6] },
      { x: 287, y: 779, w: 310, h: 411, hook: [438.8, 791.6], chest: [438.8, 997.6] },
      { x: 685, y: 779, w: 192, h: 411, hook: [843.1, 791.6], chest: [856.1, 997.6] },
    ],
  },
}

export type Court = {
  /** The ball over it: its middle and its radius. */
  ball: readonly [number, number]
  r: number
  /** Where the picture of its light lies: left, top, width and height (design/landing/build_light.py). */
  lit: readonly [number, number, number, number]
}
export const CITY: Record<Form, { w: number; h: number; courts: Partial<Record<CourtId, Court>> }> =
  {
    wide: {
      w: 1920,
      h: 1080,
      courts: {
        'football-1': { ball: [1265.8, 250.1], r: 63.1, lit: [940, 90, 621, 485] },
        badminton: { ball: [1659.1, 387.9], r: 50.9, lit: [1378, 250, 507, 394] },
        basketball: { ball: [895, 484.8], r: 59.2, lit: [604, 321, 584, 456] },
        pickleball: { ball: [1370.1, 521.6], r: 61.1, lit: [1049, 351, 602, 471] },
        tennis: { ball: [1803.8, 610], r: 62.2, lit: [1572, 432, 348, 478] },
        volleyball: { ball: [969.4, 817.7], r: 76.8, lit: [592, 589, 749, 491] },
        'football-2': { ball: [1703.5, 888.2], r: 99.3, lit: [1192, 595, 728, 485] },
      },
    },
    tall: {
      w: 783.9,
      h: 1474,
      courts: {
        'football-1': { ball: [272.1, 716], r: 48.7, lit: [35, 579, 482, 376] },
        badminton: { ball: [563.5, 858.9], r: 41.8, lit: [349, 733, 416, 327] },
        pickleball: { ball: [97.2, 948.6], r: 44.2, lit: [0, 814, 327, 343] },
        tennis: { ball: [528.1, 1099.9], r: 48.2, lit: [282, 948, 478, 373] },
        basketball: { ball: [100.8, 1215.7], r: 54.2, lit: [0, 1039, 380, 418] },
        volleyball: { ball: [581.1, 1416.7], r: 56.7, lit: [303, 1224, 480, 250] },
      },
    },
  }

/** A panel per sport in the landing's order, its colour (styles/landing) and its two players. */
export const PANELS: readonly {
  sport: FinderSport
  first: 'm' | 'w'
  /** The pictures' sizes. */
  m: readonly [number, number]
  w: readonly [number, number]
}[] = [
  { sport: 'football', first: 'm', m: [760, 900], w: [763, 900] },
  { sport: 'badminton', first: 'w', m: [489, 900], w: [502, 900] },
  { sport: 'pickleball', first: 'm', m: [900, 772], w: [900, 734] },
  { sport: 'basketball', first: 'w', m: [498, 900], w: [507, 900] },
  { sport: 'tennis', first: 'w', m: [900, 791], w: [900, 782] },
  { sport: 'volleyball', first: 'm', m: [545, 900], w: [571, 900] },
  { sport: 'futsal', first: 'w', m: [623, 900], w: [644, 900] },
  { sport: 'table_tennis', first: 'm', m: [868, 900], w: [891, 900] },
]
export const playerPicture = (sport: string, who: 'm' | 'w', small: boolean) =>
  file(`player-${slug(sport)}-${who}${small ? '-small' : ''}`)

/** The numbers on the two other shirts while no day is chosen. */
export const SHIRT_NUMBERS = [7, null, 9] as const

/** A digit as one stroke, 20 wide and 28 high. */
export const DIGITS = [
  'M6 3H14L17 6V22L14 25H6L3 22V6Z',
  'M5 9L12 3V28',
  'M3 9L7 3H14L17 7V11L4 25H18',
  'M3 3H16L10 12H13L17 16V21L13 25H6L3 22',
  'M14 28V3L3 19H20',
  'M17 3H5L4 13H13L17 17V21L13 25H3',
  'M15 3H8L3 10V21L7 25H13L17 21V17L13 13H4',
  'M2 3H17L8 28',
  'M7 14L4 11V6L7 3H13L16 6V11L13 14H7L3 18V22L6 25H14L17 22V18L13 14',
  'M5 25H12L17 18V7L13 3H7L3 7V11L7 15H16',
] as const
