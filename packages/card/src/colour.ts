/*
 * The colours of a player card (ADR 0076). One picked hue and depth give the whole card, and whatever
 * is picked, its words can be read: 4.5:1 for words, 3:1 for accents and large numbers. Pure and
 * without dependencies, so the web, the shared picture and the app all draw the same card.
 */

export type CardColours = {
  /** The upper part. */
  base: string
  /** The lower part, under the name and the skills. */
  field: string
  /** Words and the big number on the base. */
  ink: string
  /** The collar. */
  accent: string
  /** Words on the field. */
  fieldInk: string
  /** The best skill's number on the field. */
  best: string
  /** What a design draws on the base: always further from the ink than the base is. */
  tint: string
}

export const CREAM = '#fbf6e6'
export const INK = '#17301f'
export const SUN = '#ffc93c'

export const WORDS = 4.5
export const LARGE = 3

/** Colour strength of every picked colour (OKLCH chroma); less where the screen has none. */
const CHROMA = 0.125

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

function linearRgb(L: number, C: number, hue: number): number[] {
  const a = C * Math.cos((hue * Math.PI) / 180)
  const b = C * Math.sin((hue * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

/** OKLCH to a hex colour, as strong as the screen can show it. */
export function hexOf(L: number, hue: number, chroma = CHROMA): string {
  let C = chroma
  while (C > 0 && linearRgb(L, C, hue).some((v) => v < -0.0005 || v > 1.0005)) C -= 0.004
  const byte = (v: number) =>
    Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${linearRgb(L, Math.max(C, 0), hue).map(byte).join('')}`
}

export function luminance(hex: string): number {
  const part = (i: number) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5)
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** The whole card from a hue (0 to 359) and a depth (OKLCH lightness in percent, 26 to 88). */
export function makeColours(hue: number, depth: number): CardColours {
  let l = depth / 100
  let base = hexOf(l, hue)
  const dark = contrast(base, CREAM) >= WORDS
  const ink = dark ? CREAM : INK
  // A middle tone reads with neither ink: it moves towards the light until it does.
  if (!dark) while (contrast(base, ink) < WORDS) base = hexOf((l += 0.01), hue)
  let fieldL = dark ? l + 0.1 : l - 0.32
  let field = hexOf(fieldL, hue)
  while (contrast(field, CREAM) < WORDS) field = hexOf((fieldL -= 0.01), hue)
  // The two parts of the card stay two.
  while (contrast(field, base) < 1.25 && fieldL > 0.1) field = hexOf((fieldL -= 0.01), hue)
  return {
    base,
    field,
    ink,
    accent: contrast(base, SUN) >= LARGE ? SUN : ink,
    fieldInk: CREAM,
    best: contrast(field, SUN) >= LARGE ? SUN : CREAM,
    tint: hexOf(dark ? Math.max(0.14, l - 0.05) : Math.min(0.97, l + 0.06), hue),
  }
}

/** Eight ready colours for people who do not want to look for one. */
export const READY_COLOURS: readonly { hue: number; depth: number }[] = [
  { hue: 29, depth: 55 },
  { hue: 60, depth: 74 },
  { hue: 88, depth: 86 },
  { hue: 145, depth: 40 },
  { hue: 180, depth: 42 },
  { hue: 235, depth: 76 },
  { hue: 262, depth: 42 },
  { hue: 345, depth: 45 },
]
