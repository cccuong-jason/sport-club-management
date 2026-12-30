import { escapeRegExp, foldAligned } from '../text'

/** Matching of folded config phrases as whole words, minding the accents of the text (ADR 0073). */

export const bounded = (words: readonly string[]) =>
  new RegExp(
    `(?<![a-z0-9])(?:${[...words]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join('|')})(?![a-z0-9])`,
    'g',
  )

export const has = (re: RegExp, s: string) => {
  re.lastIndex = 0
  return re.test(s)
}

export const startsWith = (re: RegExp, s: string) => {
  re.lastIndex = 0
  return re.exec(s)?.index === 0
}

const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s)

/**
 * Folds text and blanks out words that only look right without their accents. `spelling`: the
 * accented forms a folded phrase may have.
 */
export function accentReader(spelling: Record<string, readonly string[]>) {
  const forms = new Map(
    Object.entries(spelling).map(([k, v]) => [k, v.map((w) => w.normalize('NFC').toLowerCase())]),
  )
  const spelled = bounded([...forms.keys()])
  return (text: string): string => {
    const { chars, folded } = foldAligned(text.replace(/\s+/g, ' '))
    // Somebody who types no accents at all may mean any spelling; a text with accents means it.
    if (isAscii(text)) return folded
    return folded.replace(spelled, (m, at: number) => {
      const written = chars
        .slice(at, at + m.length)
        .join('')
        .toLowerCase()
      return forms.get(m)?.includes(written) ? m : '#'.repeat(m.length)
    })
  }
}
