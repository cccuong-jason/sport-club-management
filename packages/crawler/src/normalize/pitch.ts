import type { PitchType } from '@scm/contract'
import vocabulary from '../../config/vocabulary.vi.json'
import { alternation, fold } from '../text'

const P = vocabulary.pitch

const SIZE = alternation([...P.sizes, ...P.otherSizes])
const BEFORE = new RegExp(`\\b(?:${alternation(P.pitchWords)})\\s*(${SIZE})\\b`, 'g')
const AFTER = new RegExp(`\\b(${SIZE})\\s*(?:${alternation(P.playerWords)})\\b`, 'g')
const ALIASES = new RegExp(`\\b(${alternation(Object.keys(P.aliases))})\\b`, 'g')

function asType(size: string): PitchType {
  return (P.sizes as string[]).includes(size) ? (size as PitchType) : 'other'
}

/**
 * Pitch types mentioned in text: a pitch word or a players word with a size
 * (5, 7, 11), or an alias such as "futsal" (see config/vocabulary.vi.json).
 * Other sizes (9) are 'other'. Unique, in order of mention.
 */
export function detectPitchTypes(raw: string): PitchType[] {
  const s = fold(raw)
  const found: { at: number; type: PitchType }[] = []
  for (const m of s.matchAll(BEFORE)) found.push({ at: m.index, type: asType(m[1]!) })
  for (const m of s.matchAll(AFTER)) found.push({ at: m.index, type: asType(m[1]!) })
  for (const m of s.matchAll(ALIASES)) {
    found.push({ at: m.index, type: (P.aliases as Record<string, PitchType>)[m[1]!]! })
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.type))]
}

/** Removes pitch-size mentions from already folded text. */
export function stripPitchTypes(folded: string): string {
  return folded.replace(BEFORE, ' ').replace(AFTER, ' ')
}
