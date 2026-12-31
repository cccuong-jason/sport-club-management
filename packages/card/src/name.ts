/*
 * A name on a card: one line as large as it fits, or two. There is nothing to measure with on a
 * server, so widths are an estimate for the heavy face the names are set in, on the wide side.
 */

const WIDE = /[MWmw@%]/
const NARROW = /[IJijlftr.,:;'’\-|() ]/

const lettersOf = (text: string) => [...text.normalize('NFC')]

/** Width in em. */
export function widthOf(text: string): number {
  return lettersOf(text).reduce((sum, ch) => {
    const bare = ch.normalize('NFD')[0]!
    if (WIDE.test(bare)) return sum + 0.95
    if (NARROW.test(bare)) return sum + 0.42
    return sum + (bare === bare.toUpperCase() && bare !== bare.toLowerCase() ? 0.76 : 0.6)
  }, 0)
}

export type NameLines = { lines: string[]; size: number }

/** Smallest size of a name; a longer one ends in "…". */
const LEAST = 15

function cut(line: string, size: number, room: number): string {
  if (widthOf(line) * size <= room) return line
  const letters = lettersOf(line)
  while (letters.length > 1 && widthOf(`${letters.join('')}…`) * size > room) letters.pop()
  return `${letters.join('').trimEnd()}…`
}

/** `room` is the width of the line, `one` and `two` the largest sizes for one line and for two. */
export function fitName(name: string, room: number, one = 31, two = 20): NameLines {
  const text = name.trim().replace(/\s+/g, ' ')
  const single = Math.min(one, room / widthOf(text))
  if (single >= two + 2 || !/[ -]/.test(text)) {
    const size = Math.max(LEAST, single)
    return { lines: [cut(text, size, room)], size: Math.floor(size * 2) / 2 }
  }
  // The break that leaves the two lines most alike.
  const words = text.split(/ |(?<=-)/)
  const join = (part: string[]) => part.join(' ').replaceAll('- ', '-')
  const breaks = words
    .slice(1)
    .map((_, i) => [join(words.slice(0, i + 1)), join(words.slice(i + 1))])
  const widest = (pair: string[]) => Math.max(...pair.map(widthOf))
  const best = breaks.reduce((a, b) => (widest(b) < widest(a) ? b : a))
  const size = Math.max(LEAST, Math.min(two, room / widest(best)))
  return { lines: best.map((l) => cut(l, size, room)), size: Math.floor(size * 2) / 2 }
}
