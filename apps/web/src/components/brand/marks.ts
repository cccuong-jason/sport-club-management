/*
 * The brand's drawn signs (ADR 0061), as plain path data: the question mark on an empty kit, the
 * numbers on a worn one, and the logo's jersey and letters. Paths and not text, so no font is
 * waited for and the icons (scripts/brand-icons.mjs) are the same drawing.
 */

/** Drawn with a stroke of 9.5 on a jersey 100 wide; the dot is filled. */
export const ASK = 'M37 49V43L44 36H57L63 42V50L51 58V66'
export const ASK_DOT = 'M46 71.5H56V81.5H46Z'
export const JERSEY =
  'M35 14L14 19L-4 46L18 60L27 49L31 90H69L73 49L82 60L104 46L86 19L65 14L50 28Z'

/** Each 20 wide and 28 high, for a stroke of 6.5. */
const DIGITS = [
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
]

/** A shirt number, centred on x = 0 and standing on y = 0. */
export function numberPaths(value: number): { d: string; x: number }[] {
  const digits = [...String(value)]
  const width = digits.length * 23 - 3
  return digits.map((digit, i) => ({ d: DIGITS[Number(digit)]!, x: i * 23 - width / 2 }))
}

/** What the near sleeve leaves of the chest, in the drawing's units, and the tallest letters. */
const CHEST = 36
const NAME_MAX = 15
/** A capital of the heavy numeral face is about this wide, in its own size. */
const CAPITAL = 0.7
const LONGEST = 12

/**
 * A name as a shirt carries it: the given name (the last word in Vietnamese) in capitals, as large
 * as the chest allows. Null without one.
 */
export function shirtName(name: string): { text: string; size: number } | null {
  const word = [...(name.normalize('NFC').trim().split(/\s+/).at(-1) ?? '').toLocaleUpperCase('vi')]
  if (!word.length) return null
  const text =
    word.length > LONGEST ? `${word.slice(0, LONGEST - 1).join('')}\u2026` : word.join('')
  const size = Math.min(NAME_MAX, CHEST / (CAPITAL * [...text].length))
  return { text, size: Math.round(size * 10) / 10 }
}

const LETTERS = {
  S: 'M46 8.5H17L8.5 17V27L17 35H38L46 43V53L38 61.5H6',
  A: 'M8.5 70V22L22 8.5H33L46.5 22V70M8.5 47H46.5',
  N: 'M8.5 70V0M46.5 70V0M9 6L46 64',
  C: 'M48 8.5H22L8.5 22V48L22 61.5H48',
  H: 'M8.5 0V70M46.5 0V70M8.5 35H46.5',
  U: 'M8.5 0V48L22 61.5H33L46.5 48V0',
}
/** The roof on both A's, and the hook on the last: a question mark again. */
export const ROOF = 'M11 -9L27.5 -22L44 -9'
export const HOOK = 'M47 -28V-34L52 -39H61L66 -34V-28L57 -21V-14'

const WORD: (keyof typeof LETTERS | null)[] = ['S', 'A', 'N', null, 'C', 'H', 'U', 'A', 'N']
let end = 0
/** The letters of the name with their places, left to right. */
export const WORDMARK = WORD.flatMap((letter) => {
  const x = end
  end += letter ? 63.5 : 26
  return letter ? [{ x, d: LETTERS[letter], roof: letter === 'A' }] : []
})
export const WORDMARK_WIDTH = end
export const HOOK_X = WORDMARK.filter((l) => l.roof).at(-1)!.x
