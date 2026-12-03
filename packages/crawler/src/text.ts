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
