import districtJson from '../../../config/venue-district.vi.json'
import { foldAccents, simplifyText } from './normalize'

/*
 * The short area label a card shows next to a venue name (ADR 0057): the district an address
 * names, else its ward, else nothing. It reads the address and invents nothing: a part without
 * a marker ("..., Phu Nhuan, HCMC") could be a street, so it is not used. Districts were
 * abolished in July 2025 but people still write and look for them, so they come first.
 * The vocabulary is data (config/venue-district.vi.json), not code.
 */

const list = (key: keyof typeof districtJson): string[] => {
  const v: unknown = districtJson[key]
  if (!Array.isArray(v) || v.length === 0) throw new Error(`venue-district: ${key} must be a list`)
  return v as string[]
}

/** Each word as written and folded, longest first, inner spaces flexible. */
const words = (key: keyof typeof districtJson) =>
  [...new Set(list(key).flatMap((w) => [w.normalize('NFC'), foldAccents(w)]))]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/ /g, '\\s+'))
    .join('|')

const marker = (full: string, abbr: string) =>
  new RegExp(`^(?:(?:${full})\\s+|(?:${abbr})(?:\\.\\s*|\\s*(?=\\d)))`)

const DISTRICT = marker(words('districtWords'), words('districtAbbreviations'))
const CITY = marker(words('cityWords'), words('cityAbbreviations'))
const WARD = marker(words('wardWords'), words('wardAbbreviations'))
/** Abbreviations that start a new part inside an address without commas ("12 Le Loi Q.1 TP.HCM"). */
const INNER = new RegExp(
  `\\s+(?=(?:${[words('districtAbbreviations'), words('cityAbbreviations'), words('wardAbbreviations')].join('|')})(?:\\.|\\d))`,
)
const STREETS = list('streetPrefixes')
const COUNTRIES = new Set(list('countries'))
const POSTCODE = /^\d{5,6}$/

const MAX_LENGTH = 60

function partsOf(address: string): string[] {
  const parts = address
    .normalize('NFC')
    .replace(/\s+\d{5,6}\s*$/, '')
    .split(/[,;\n]|\s+-\s+/)
  // With commas, a street such as "Duong P. Hung" stays whole.
  const split =
    parts.length > 2
      ? parts
      : parts.flatMap((p) => {
          // Split the original at the places found in its lower-case twin (same length).
          const out: string[] = []
          let rest = p
          for (;;) {
            const m = INNER.exec(rest.toLowerCase())
            if (!m) break
            out.push(rest.slice(0, m.index))
            rest = rest.slice(m.index + m[0].length)
          }
          return [...out, rest]
        })
  const clean = split.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean)
  while (clean.length) {
    const key = simplifyText(clean[clean.length - 1]!)
    if (!COUNTRIES.has(key) && !POSTCODE.test(key)) break
    clean.pop()
  }
  return clean
}

/** The name after the marker, or null when the part does not start with one. */
function after(part: string, re: RegExp): string | null {
  const m = re.exec(part.toLowerCase())
  const name = m
    ? part
        .slice(m[0].length)
        .replace(/[.\s]+$/, '')
        .trim()
    : ''
  return name && name.length <= MAX_LENGTH ? name : null
}

/** "District 1" or "Phu Nhuan" (as written) from an address; null when it names neither. */
export function districtLabelOf(address: string | null | undefined): string | null {
  if (!address) return null
  const parts = partsOf(address)
  let district: string | null = null
  let city: string | null = null
  let ward: string | null = null
  parts.forEach((part, i) => {
    const key = simplifyText(part)
    if (STREETS.some((s) => key.startsWith(`${s} `))) return
    const d = after(part, DISTRICT)
    if (d) {
      if (/^\d{1,2}$/.test(d)) {
        district = districtJson.numberedDistrict.replace('{n}', String(Number(d)))
      } else if (!/^\d/.test(d)) district = d
      return
    }
    const c = after(part, CITY)
    if (c) {
      // A city inside a province ("TP. Thu Duc, TP.HCM"); the last part is the province itself.
      if (i < parts.length - 1 && !/^\d/.test(c)) city = c
      return
    }
    // A numbered ward repeats in every district: alone it says nothing.
    const w = after(part, WARD)
    if (w && !/^\d/.test(w)) ward = w
  })
  return district ?? city ?? ward
}
