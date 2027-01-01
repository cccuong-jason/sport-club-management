import nameMatchingJson from '../../../config/venue-name-matching.vi.json'
import { simplifyText } from '../../venue-truth/domain/normalize'

/*
 * House number, street and province of an address as one key ("66b|trieu khuc|ha noi"), for
 * venues without a pin (ADR 0089). Wards and districts are left out on purpose: sources write
 * the units of before or after July 2025. Null unless all three parts are there. Words are
 * matching data in config/venue-name-matching.vi.json.
 */

const { streetWords, provinceWords, provinceAliases, countryWords } = nameMatchingJson

const alt = (xs: readonly string[]) => [...xs].sort((a, b) => b.length - a.length).join('|')
const STREET = new RegExp(`^(?:so )?(\\d+[a-z]?) (?:(?:${alt(streetWords)}) )*([a-z].*)$`)
const PROVINCE_WORD = new RegExp(`^(?:${alt(provinceWords)}) `)
const COUNTRY = new Set(countryWords)
const ALIASES = new Map(Object.entries(provinceAliases))

export function streetKeyOf(address: string): string | null {
  const parts = address
    .replace(/\([^()]*\)/g, ' ')
    .split(/[,;\n]/)
    .map(simplifyText)
    .filter((p) => p && !COUNTRY.has(p) && !/^\d{5,6}$/.test(p))
  if (parts.length < 2) return null
  const last = parts.at(-1)!
  const province = ALIASES.get(last) ?? last.replace(PROVINCE_WORD, '')
  for (const p of parts.slice(0, -1)) {
    // "12/3 Le Loi" is an alley of number 12: simplified it reads "12 3 le loi" and is no key.
    const m = STREET.exec(p)
    if (m) return `${m[1]}|${m[2]}|${ALIASES.get(province) ?? province}`
  }
  return null
}
