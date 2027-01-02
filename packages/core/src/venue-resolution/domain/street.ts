import nameMatchingJson from '../../../config/venue-name-matching.vi.json'
import { foldAccents, simplifyText } from '../../venue-truth/domain/normalize'

/*
 * House number, street and province of an address as one key ("66b|trieu khuc|ha noi"), for
 * venues without a pin (ADR 0089). Wards and districts are left out on purpose: sources write
 * the units of before or after July 2025. Null unless all three parts are there. Words are
 * matching data in config/venue-name-matching.vi.json.
 */

const { streetWords, provinceWords, provinceAliases, countryWords } = nameMatchingJson

const alt = (xs: readonly string[]) => [...xs].sort((a, b) => b.length - a.length).join('|')
const STREET = new RegExp(`^(?:(?:${alt(streetWords)}) )*([a-z].*)$`)
/** "66B", "so 12", "262/13/2": a number in an alley is a door of its own. */
const NUMBER = /^\s*(?:so\s+)?(\d+[a-z]?(?:\/\d+[a-z]?)*)(?=[\s.])/
const PROVINCE_WORD = new RegExp(`^(?:${alt(provinceWords)}) `)
const COUNTRY = new Set(countryWords)
const ALIASES = new Map(Object.entries(provinceAliases))

export function streetKeyOf(address: string): string | null {
  const parts = address
    .replace(/\([^()]*\)/g, ' ')
    .split(/[,;\n]/)
    .filter((p) => {
      const s = simplifyText(p)
      return s && !COUNTRY.has(s) && !/^\d{5,6}$/.test(s)
    })
  if (parts.length < 2) return null
  // "Ho Chi Minh 70000" carries a postcode.
  const last = simplifyText(parts.at(-1)!).replace(/ \d{5,6}$/, '')
  const province = ALIASES.get(last) ?? last.replace(PROVINCE_WORD, '')
  for (const p of parts.slice(0, -1)) {
    const number = NUMBER.exec(foldAccents(p))
    if (!number) continue
    const m = STREET.exec(simplifyText(foldAccents(p).slice(number[0].length)))
    if (m) return `${number[1]}|${m[1]}|${ALIASES.get(province) ?? province}`
  }
  return null
}
