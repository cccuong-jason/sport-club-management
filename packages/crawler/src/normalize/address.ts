import vocab from '../../config/address.vi.json'
import { loadAreas, type Area } from '../area'
import { alternation, fold, foldAligned } from '../text'

/*
 * Vietnamese addresses as people write them: "12 Nguyen Van Linh, P. Tan Phong, Q.7, TP.HCM",
 * "Phuong Tan My, Thanh pho Ho Chi Minh" (the two-level form since 1 July 2025), "xa X, huyen
 * Y, tinh Z" with a province merged in 2025. The parser finds the province (mapping former
 * provinces to the 34 current ones), the ward or commune, and the former district when the
 * address still carries one. It reads; it does not validate against a gazetteer.
 */

export type ParsedAddress = {
  /** Street part (house number and street), as written. */
  street: string | null
  /** Ward, commune or special zone name as written, without its marker. */
  ward: string | null
  /** Former district-level unit (abolished July 2025) as written, without its marker. */
  district: string | null
  /** Current province id (config/areas.json). */
  provinceId: string | null
  /** The province as written when it is a former one (merged in 2025). */
  legacyProvince: string | null
  /** 'VN', 'foreign' when the address names another country, null when it names none. */
  country: 'VN' | 'foreign' | null
}

export type ProvinceIndex = {
  /** normalized name -> province id, plus whether the name is a former province. */
  names: Map<string, { id: string; legacy: boolean }>
  /** unique district-level locality -> province id (names in two provinces are left out). */
  localities: Map<string, string>
}

/** fold, punctuation to spaces, collapsed: "Ba Ria - Vung Tau" and "ba ria vung tau" compare equal. */
export const addressKey = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const PROVINCE_PREFIX = new RegExp(`^(?:${alternation(vocab.markers.province)})\\s+`)

export function provinceIndex(areas: Area[] = loadAreas()): ProvinceIndex {
  const names = new Map<string, { id: string; legacy: boolean }>()
  const counts = new Map<string, Set<string>>()
  for (const a of areas) {
    if (a.kind === 'district') continue
    const own = addressKey(a.name).replace(PROVINCE_PREFIX, '')
    names.set(own, { id: a.id, legacy: false })
    names.set(addressKey(a.name), { id: a.id, legacy: false })
    if (a.nameEn) names.set(addressKey(a.nameEn), { id: a.id, legacy: false })
    for (const l of a.legacyProvinces) {
      const k = addressKey(l).replace(PROVINCE_PREFIX, '')
      if (!names.has(k)) names.set(k, { id: a.id, legacy: true })
    }
    for (const loc of a.localities) {
      const k = addressKey(loc)
      const set = counts.get(k) ?? new Set<string>()
      set.add(a.id)
      counts.set(k, set)
    }
  }
  for (const [id, aliases] of Object.entries(vocab.provinceAliases)) {
    for (const alias of aliases) names.set(addressKey(alias), { id, legacy: false })
  }
  const localities = new Map<string, string>()
  for (const [k, ids] of counts) if (ids.size === 1) localities.set(k, [...ids][0]!)
  return { names, localities }
}

let sharedIndex: ProvinceIndex | null = null
const defaultIndex = () => (sharedIndex ??= provinceIndex())

const M = vocab.markers
/** A marker at the start of a segment: full words need a space after; abbreviations a dot or digit. */
const wordMarker = (words: string[]) => new RegExp(`^(?:${alternation(words)})(?:\\s+|\\.\\s*)`)
const abbrMarker = (abbrs: string[]) => new RegExp(`^(?:${alternation(abbrs)})(?:\\.\\s*|(?=\\d))`)
const WARD = [wordMarker(M.ward), abbrMarker(M.wardAbbr)]
const DISTRICT = [wordMarker(M.district), abbrMarker(M.districtAbbr)]

/**
 * Marker positions inside a segment without commas ("123 Le Loi P. Ben Thanh Q.1 TP.HCM"):
 * each starts a new segment. Full words need a following word; abbreviations a dot or digit.
 */
const INNER = new RegExp(
  `\\s(?=(?:${alternation([...M.ward, ...M.district, 'tinh'])})\\s|(?:${alternation([...M.wardAbbr, ...M.districtAbbr])})(?:\\.|\\d))`,
  'g',
)

function stripMarker(seg: string, folded: string, markers: RegExp[]): string | null {
  for (const re of markers) {
    const m = re.exec(folded)
    if (m) return seg.slice(m[0].length).trim() || null
  }
  return null
}

function splitSegments(raw: string, index: ProvinceIndex): { text: string; folded: string }[] {
  const out: { text: string; folded: string }[] = []
  // A dash separates parts too, except inside a province's own name ("Ba Ria - Vung Tau").
  const isProvince = (s: string) => {
    const k = addressKey(s)
    return index.names.has(k) || index.names.has(k.replace(PROVINCE_PREFIX, ''))
  }
  const parts = raw
    .split(/\s*[,;\n]\s*/)
    .flatMap((part) => (isProvince(part) ? [part] : part.split(/\s+-\s+/)))
  // Markers inside a segment split it only when the address has (almost) no commas: in a
  // comma-separated address a street such as "Xa lo Ha Noi" must stay whole.
  const inner = parts.length <= 2
  for (const part of parts) {
    const { chars, folded: lower } = foldAligned(part.trim())
    let last = 0
    for (const m of inner ? lower.matchAll(INNER) : []) {
      out.push({
        text: chars.slice(last, m.index).join('').trim(),
        folded: lower.slice(last, m.index).trim(),
      })
      last = m.index + 1
    }
    out.push({ text: chars.slice(last).join('').trim(), folded: lower.slice(last).trim() })
  }
  return out.filter((s) => s.text.length > 0)
}

const COUNTRY_VN = new Set(vocab.country.vietnam.map(addressKey))
const COUNTRY_FOREIGN = new Set(vocab.country.foreign.map(addressKey))
const POSTCODE = /^\d{5,6}$/

/** Parses an address. Unknown parts stay null; nothing is invented. */
export function parseAddress(raw: string, index: ProvinceIndex = defaultIndex()): ParsedAddress {
  const out: ParsedAddress = {
    street: null,
    ward: null,
    district: null,
    provinceId: null,
    legacyProvince: null,
    country: null,
  }
  const segs = splitSegments(raw.replace(/\s+\d{5,6}\s*$/, ''), index)
  const accented = fold(raw) !== raw.toLowerCase().replace(/\s+/g, ' ').trim()
  // Country and postcode at the end.
  while (segs.length) {
    const k = addressKey(segs.at(-1)!.text)
    if (POSTCODE.test(k)) segs.pop()
    else if (COUNTRY_VN.has(k)) {
      out.country = 'VN'
      segs.pop()
    } else if (COUNTRY_FOREIGN.has(k)) {
      out.country = 'foreign'
      return out
    } else break
  }

  // The province: the last segment that names one (with or without "tinh"/"tp").
  for (let i = segs.length - 1; i >= 0 && i >= segs.length - 2; i--) {
    const k = addressKey(segs[i]!.text)
    const hit = index.names.get(k) ?? index.names.get(k.replace(PROVINCE_PREFIX, ''))
    if (hit) {
      out.provinceId = hit.id
      if (hit.legacy) {
        const seg = segs[i]!
        const m = PROVINCE_PREFIX.exec(seg.folded)
        out.legacyProvince = m ? Array.from(seg.text).slice(m[0].length).join('') : seg.text
      }
      segs.splice(i, 1)
      break
    }
  }

  // From the end: the ward and the district sit after the street.
  const rest: string[] = []
  for (const s of segs.slice().reverse()) {
    const ward = out.ward === null ? stripMarker(s.text, s.folded, WARD) : null
    if (ward) {
      out.ward = ward
      continue
    }
    // In an address written with accents, a plain "Quan" is a name ("Quan Hoa"), not the marker.
    const name = accented && /^quan\s/i.test(s.text)
    const district = out.district === null && !name ? stripMarker(s.text, s.folded, DISTRICT) : null
    if (district) {
      out.district = district
      continue
    }
    rest.unshift(s.text)
  }
  if (out.provinceId === null) {
    // No province written: a district-level name that exists in only one province decides it.
    const names = [out.district, ...segs.map((x) => x.text).reverse()]
    if (out.district && /^\d+$/.test(out.district)) names.unshift(`quan ${out.district}`)
    for (const name of names) {
      const id = name ? index.localities.get(addressKey(name)) : undefined
      if (id) {
        out.provinceId = id
        break
      }
    }
  }
  out.street = rest.length ? rest.join(', ') : null
  if (out.provinceId && out.country === null) out.country = 'VN'
  return out
}
