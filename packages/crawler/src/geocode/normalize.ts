import vocab from '../../config/geocode.vi.json'
import { findArea, loadAreas, type Area } from '../area'
import { addressKey, parseAddress, provinceIndex, type ProvinceIndex } from '../normalize/address'
import { alternation, foldAligned } from '../text'

/*
 * Vietnamese addresses made ready for a geocoder (ADR 0037). `parseAddress` already reads the
 * markers and their abbreviations (P., Q., TP., TX., H., TT.) and maps a former province to
 * the current one (2025 merger, ADR 0035). On top of that this module splits the street part
 * into a house number and a road: "so 12-14" is house 12, "12/3A" is the alley at house 12,
 * "Ngo 5 Lang Ha" / "Ng. 5" / "hem" / "kiet" is the alley at house 5 of that road.
 */

export type GeocodeAddress = {
  /** The address as given. */
  raw: string
  /** First house number of a range or alley ("12" from "12-14", "12/3A", "hem 12"). */
  houseNumber: string | null
  /** Road name without house number or alley marker, as written. */
  road: string | null
  /** Ward, commune or special zone as written, without its marker. */
  ward: string | null
  /** True for a numbered ward ("P.12"): abolished in 2025, only meaningful with its district. */
  wardNumbered: boolean
  /** Former district as written, without its marker. */
  district: string | null
  /** Current province id and its name (config/areas.json). */
  provinceId: string | null
  provinceName: string | null
  /** Former province as written, when the address uses one. */
  legacyProvince: string | null
  /** The address names another country: never geocoded. */
  foreign: boolean
}

const HOUSE_PREFIX = new RegExp(`^(?:${alternation(vocab.houseNumberPrefixes)})\\s+(?=\\d)`)
const ALLEY = new RegExp(
  `^(?:(?:${alternation(vocab.alleyMarkers)})\\s*|(?:${alternation(vocab.alleyAbbreviations)})\\.\\s*)(?=\\d)`,
)
/** "12", "12A", "12-14", "12 - 14B", "12/3A", "12/3/5": the first number is the one on the road. */
const NUMBER = /^(\d{1,5}[a-z]?)(?:\s*[-/]\s*\d{1,5}[a-z]?)*(?:\s+|,\s*|$)/

/** Splits one street segment into house number and road. */
export function splitStreet(segment: string): { houseNumber: string | null; road: string | null } {
  const { chars, folded } = foldAligned(segment.trim())
  let at = 0
  const prefix = HOUSE_PREFIX.exec(folded)
  if (prefix) at = prefix[0].length
  const alley = ALLEY.exec(folded.slice(at))
  if (alley) at += alley[0].length
  const num = NUMBER.exec(folded.slice(at))
  if (!num) {
    const road = chars.join('').trim()
    return { houseNumber: null, road: road || null }
  }
  const houseNumber = chars
    .slice(at, at + num[1]!.length)
    .join('')
    .toUpperCase()
  const road = chars
    .slice(at + num[0].length)
    .join('')
    .replace(/^[\s,.-]+/, '')
    .trim()
  return { houseNumber, road: road || null }
}

const STARTS_WITH_NUMBER = /^\s*\d/

/** The street segment that names the road: one starting with a number or an alley, else the last. */
function streetSegment(street: string): string {
  const segs = street.split(/\s*,\s*/).filter(Boolean)
  for (const s of segs) {
    const f = foldAligned(s).folded
    if (STARTS_WITH_NUMBER.test(f) || HOUSE_PREFIX.test(f) || ALLEY.test(f)) return s
  }
  return segs.at(-1) ?? street
}

let shared: { index: ProvinceIndex; areas: Area[] } | null = null
const defaults = () => {
  if (!shared) {
    const areas = loadAreas()
    shared = { areas, index: provinceIndex(areas) }
  }
  return shared
}

/** Normalizes an address for geocoding. Unknown parts stay null; nothing is invented. */
export function normalizeAddress(
  raw: string,
  opts: { index?: ProvinceIndex; areas?: Area[] } = {},
): GeocodeAddress {
  const d = opts.index && opts.areas ? { index: opts.index, areas: opts.areas } : defaults()
  const p = parseAddress(raw, d.index)
  const street = p.street ? splitStreet(streetSegment(p.street)) : { houseNumber: null, road: null }
  const area = p.provinceId ? findArea(d.areas, p.provinceId) : null
  return {
    raw,
    houseNumber: street.houseNumber,
    road: street.road,
    ward: p.ward,
    wardNumbered: p.ward !== null && /^\d+$/.test(p.ward.trim()),
    district: p.district,
    provinceId: p.provinceId,
    provinceName: area?.name ?? null,
    legacyProvince: p.legacyProvince,
    foreign: p.country === 'foreign',
  }
}

export type GeocodeLevel = 'house' | 'street' | 'ward' | 'district' | 'province'

export type GeocodeQuery = {
  /** Free-form query sent to the geocoder. */
  q: string
  /** What the rung looks for: a named place (the venue), or an address. */
  kind: 'poi' | 'address'
  /** Finest level this rung can give. */
  level: GeocodeLevel
}

const NUMBERED = (word: string, n: string) => `${word} ${n.trim()}`

/**
 * The query ladder, most precise first: the venue by name in its ward, then house + road,
 * road, ward, former district. Every rung names the province; an address without a province
 * gets no query (a road name alone matches all over the country). Identical queries are
 * dropped.
 */
export function geocodeQueries(a: GeocodeAddress, venueName?: string | null): GeocodeQuery[] {
  if (a.foreign || !a.provinceName) return []
  const province = a.provinceName
  const district = a.district
    ? /^\d+$/.test(a.district.trim())
      ? NUMBERED(vocab.query.numberedDistrict, a.district)
      : a.district
    : null
  // A numbered ward needs its former district; a named ward stands on its own.
  const ward = a.ward
    ? a.wardNumbered
      ? district
        ? `${NUMBERED(vocab.query.numberedWard, a.ward)}, ${district}`
        : null
      : a.ward
    : null
  const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ')
  const out: GeocodeQuery[] = []
  const name = venueName?.trim()
  // The venue by name: in its named ward or former district (numbered wards are gone from the
  // map since 2025), else in the province.
  const namedDistrict = a.district && !/^\d+$/.test(a.district.trim()) ? a.district : null
  const near = a.ward && !a.wardNumbered ? a.ward : namedDistrict
  if (name) out.push({ q: join(name, near, province), kind: 'poi', level: 'house' })
  if (a.houseNumber && a.road) {
    if (ward)
      out.push({
        q: join(`${a.houseNumber} ${a.road}`, ward, province),
        kind: 'address',
        level: 'house',
      })
    else if (district)
      out.push({
        q: join(`${a.houseNumber} ${a.road}`, district, province),
        kind: 'address',
        level: 'house',
      })
  }
  if (a.road) {
    if (ward) out.push({ q: join(a.road, ward, province), kind: 'address', level: 'street' })
    else if (district)
      out.push({ q: join(a.road, district, province), kind: 'address', level: 'street' })
  }
  if (ward && !a.wardNumbered) out.push({ q: join(ward, province), kind: 'address', level: 'ward' })
  if (district) out.push({ q: join(district, province), kind: 'address', level: 'district' })
  const seen = new Set<string>()
  return out.filter((x) => {
    const k = addressKey(x.q)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
