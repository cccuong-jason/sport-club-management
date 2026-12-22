import keywords from '../../config/keywords.vi.json'
import { normalizeVnPhone } from '../normalize/phone'
import { alternation, fold } from '../text'

/*
 * Demo and sample entries booking platforms leave in their public listings ("Demo pitch",
 * 0901234567): never a venue (ADR 0058).
 */

const P = keywords.placeholders
const NAME = new RegExp(`(?<![a-z0-9])(?:${alternation(P.names)})(?![a-z0-9])`)
const PHONES = new Set(P.phones.map((p) => normalizeVnPhone(p)))

/** A number nobody has: the listed samples, or one digit repeated ("0900000000"). */
export function isPlaceholderPhone(raw: string): boolean {
  const n = normalizeVnPhone(raw)
  return n !== null && (PHONES.has(n) || /(\d)\1{6,}$/.test(n))
}

export const isDemoName = (name: string) => NAME.test(fold(name))

/** True when the entry gives phone numbers and every one is a sample. */
export const hasOnlySamplePhones = (phones: readonly string[]) =>
  phones.length > 0 && phones.every(isPlaceholderPhone)
