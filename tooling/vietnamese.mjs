// Letters Vietnamese writes with diacritics: Latin-1 vowels with grave/acute/circumflex/tilde,
// a-breve, d-stroke, i/u-tilde, o/u-horn, and the Latin Extended Additional block
// U+1EA0-U+1EF9. Built from code points so this file passes its own check (Prettier would
// turn \u escapes into the characters themselves).
const RANGES = [
  [0xc0, 0xc3],
  [0xc8, 0xca],
  [0xcc, 0xcd],
  [0xd2, 0xd5],
  [0xd9, 0xda],
  [0xdd, 0xdd],
  [0xe0, 0xe3],
  [0xe8, 0xea],
  [0xec, 0xed],
  [0xf2, 0xf5],
  [0xf9, 0xfa],
  [0xfd, 0xfd],
  [0x102, 0x103],
  [0x110, 0x111],
  [0x128, 0x129],
  [0x168, 0x169],
  [0x1a0, 0x1a1],
  [0x1af, 0x1b0],
  [0x1ea0, 0x1ef9],
]

export const VIETNAMESE_CHAR = new RegExp(
  `[${RANGES.map(([a, b]) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`).join('')}]`,
  'u',
)

/**
 * The only files that may contain Vietnamese: the web app's message catalogs, and texts the server
 * finishes itself: the venue inquiry agent's templates (ADR 0032: what the agent sends to venues on
 * Zalo) and the push messages to the mobile app (ADR 0082).
 */
export const VIETNAMESE_ALLOWED =
  /^(apps\/web\/src\/messages\/[^/]+\.json|packages\/core\/config\/(inquiry-agent-messages|push-messages)\.vi\.json)$/

export function hasVietnamese(text) {
  return VIETNAMESE_CHAR.test(text)
}
