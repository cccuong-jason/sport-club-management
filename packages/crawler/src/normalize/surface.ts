import type { PitchSurface } from '@scm/contract'
import vocabulary from '../../config/vocabulary.vi.json'
import { alternation, fold } from '../text'

const ORDER = ['artificial_grass', 'natural_grass', 'hard_court'] as const
const RULES = ORDER.map((surface) => ({
  surface,
  re: new RegExp(`(?:^|[^a-z_])(?:${alternation(vocabulary.surface[surface])})(?:$|[^a-z_])`),
}))

/**
 * Pitch surface from free text or an OSM surface tag, as a contract value.
 * Artificial grass is tried first ("artificial grass" also says "grass").
 * Text that names a surface we do not map is 'other'; empty text is null.
 */
export function normalizeSurface(raw: string | null | undefined): PitchSurface | null {
  const s = fold(raw ?? '').trim()
  if (!s) return null
  return RULES.find((r) => r.re.test(s))?.surface ?? 'other'
}
