import keywords from '../../config/keywords.vi.json'
import { alternation, foldAligned } from '../text'

/*
 * Labelled fields in free text: "Dia chi: ...", "Hotline: 09...", "Gio mo cua: 5h - 22h"
 * (written with diacritics on real pages). A value runs from its label to the next label or
 * the end of the line. Labels come from config/keywords.vi.json (folded).
 */

const L = keywords.labels
export const LABEL_FIELDS = [
  'address',
  'phone',
  'zalo',
  'hours',
  'website',
  'price',
  'facebook',
] as const
export type LabelField = (typeof LABEL_FIELDS)[number]
export type LabelledFields = Record<LabelField, string[]>

const BY_LABEL = new Map<string, LabelField>()
for (const f of LABEL_FIELDS) for (const w of L[f]) BY_LABEL.set(w, f)
const ALL = [...BY_LABEL.keys()]
const MULTI = ALL.filter((w) => w.includes(' '))
const SINGLE = ALL.filter((w) => !w.includes(' '))

/**
 * Multi-word labels may be glued to the previous word ("...Ho Chi MinhDien thoai:"); single
 * words need a boundary. All need a colon, except phone labels right before a number.
 */
const LABEL = new RegExp(
  `(?:(${alternation(MULTI)})|(?<![a-z0-9])(${alternation(SINGLE)}))\\s*(?::|(?=\\s*[+(]?\\d))`,
  'g',
)

export function labelledFields(text: string): LabelledFields {
  const out = Object.fromEntries(LABEL_FIELDS.map((f) => [f, [] as string[]])) as LabelledFields
  for (const line of text.split('\n')) {
    const { chars, folded } = foldAligned(line)
    const lower = folded.toLowerCase()
    const hits: { field: LabelField; start: number; valueAt: number }[] = []
    for (const m of lower.matchAll(LABEL)) {
      const word = (m[1] ?? m[2])!
      const field = BY_LABEL.get(word)!
      const colon = m[0].includes(':')
      // Without a colon only phone-like labels count ("Hotline 0909...").
      if (!colon && field !== 'phone' && field !== 'zalo') continue
      hits.push({ field, start: m.index, valueAt: m.index + m[0].length })
    }
    hits.forEach((h, i) => {
      const end = hits[i + 1]?.start ?? chars.length
      const value = chars
        .slice(h.valueAt, end)
        .join('')
        .replace(/^[\s:|,.-]+|[\s|,;-]+$/g, '')
        .trim()
      if (value) out[h.field].push(value)
    })
  }
  return out
}
