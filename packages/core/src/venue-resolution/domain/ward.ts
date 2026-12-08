import nameMatchingJson from '../../../config/venue-name-matching.vi.json'
import { foldAccents, simplifyText } from '../../venue-truth/domain/normalize'

/*
 * The ward (or commune) an address names, as a folded key, for entity resolution: two venues
 * in different wards are unlikely to be one. The markers are matching data in
 * config/venue-name-matching.vi.json (folded ASCII), so no Vietnamese sits in code.
 *
 * Numbered wards ("Phuong 12") repeat in every former district of a city, so a numbered
 * ward is only a key together with its district ("7/12"); without a district it is unknown
 * rather than a false "same". A city ("Thanh pho ...") is not read as a district: the word
 * names provinces too. The last marked segment wins (the ward follows the street).
 */

const FOLDED = /^[a-z0-9]+( [a-z0-9]+)*$/

function words(name: string, list: unknown): string[] {
  if (!Array.isArray(list) || list.length === 0 || !list.every((w) => FOLDED.test(String(w)))) {
    throw new Error(`venue-name-matching: ${name} must be a non-empty list of folded words`)
  }
  return [...(list as string[])].sort((a, b) => b.length - a.length)
}

const cfg = nameMatchingJson as Record<string, unknown>
const WARD_WORDS = words('wardMarkers', cfg.wardMarkers)
const WARD_ABBR = words('wardAbbreviations', cfg.wardAbbreviations)
const DISTRICT_WORDS = words('districtMarkers', cfg.districtMarkers)
const DISTRICT_ABBR = words('districtAbbreviations', cfg.districtAbbreviations)
/** Streets that start like a ward marker ("Xa lo Ha Noi" is a highway, not commune "Lo Ha Noi"). */
const STREET_PREFIXES = words('wardStreetPrefixes', cfg.wardStreetPrefixes)

const alt = (xs: string[]) => xs.map((x) => x.replace(/ /g, '\\s+')).join('|')

/** "phuong tan phong", "p.tan phong", "p12", "p 12" at the start of a folded segment. */
const WARD_RE = new RegExp(
  `^(?:(?:${alt(WARD_WORDS)})\\s+|(?:${alt(WARD_ABBR)})(?:\\.\\s*|\\s+(?=\\d)|(?=\\d)))(.+)$`,
)
const DISTRICT_RE = new RegExp(
  `^(?:(?:${alt(DISTRICT_WORDS)})\\s+|(?:${alt(DISTRICT_ABBR)})(?:\\.\\s*|\\s+(?=\\d)|(?=\\d)))(.+)$`,
)

function segments(address: string): string[] {
  return address
    .split(/[,;\n]|\s+-\s+/)
    .map((s) => foldAccents(s).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const key = (s: string) => simplifyText(s)

/**
 * The ward key of an address, or null when it names none (or only a number without a
 * district). "12 Nguyen Van Linh, P. Tan Phong, Q.7" -> "tan phong"; "P.12, Q.Go Vap" ->
 * "go vap/12"; "P.12, TP.HCM" -> null.
 */
export function wardKeyOf(address: string): string | null {
  let ward: string | null = null
  let district: string | null = null
  for (const seg of segments(address)) {
    if (STREET_PREFIXES.some((p) => seg === p || seg.startsWith(`${p} `))) continue
    const w = WARD_RE.exec(seg)
    if (w) {
      ward = key(w[1]!)
      continue
    }
    const d = DISTRICT_RE.exec(seg)
    if (d) district = key(d[1]!)
  }
  if (!ward) return null
  if (/^\d+$/.test(ward)) return district ? `${district}/${ward}` : null
  return ward
}
