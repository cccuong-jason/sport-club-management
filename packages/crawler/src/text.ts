// Built from code points: Prettier would turn escapes into the characters themselves,
// and the repo keeps Vietnamese letters out of source files.
const COMBINING_MARKS = new RegExp(
  `[${String.fromCodePoint(0x300)}-${String.fromCodePoint(0x36f)}]`,
  'g',
)
const D_STROKE = new RegExp(`[${String.fromCodePoint(0x110, 0x111)}]`, 'g')

/**
 * Folds text for matching: lowercase, diacritics removed, the letter d-stroke
 * mapped to d, whitespace collapsed. Vietnamese with and without accents (as
 * people often type it) then compare equal.
 */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(D_STROKE, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Escapes a literal for use inside a RegExp. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Alternation of literals, longest first so "tran dau" wins over "tran". */
export function alternation(words: readonly string[]): string {
  return [...words]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')
}

/**
 * Folds one code point at a time, so position i of `folded` is code point i of `chars`:
 * a match in folded text can be cut out of the original with its diacritics.
 */
export function foldAligned(s: string): { chars: string[]; folded: string } {
  const chars = Array.from(s.normalize('NFC'))
  const folded = chars
    .map((c) => {
      // A character that folds to nothing (a lone combining mark) or to several keeps one slot.
      const f = fold(c)
      return f.length === 1 ? f : f.charAt(0) || ' '
    })
    .join('')
  return { chars, folded }
}
