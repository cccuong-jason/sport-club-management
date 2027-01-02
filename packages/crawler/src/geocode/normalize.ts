import vocab from '../../config/geocode.vi.json'
import { findArea, loadAreas, type Area } from '../area'
import {
  addressKey,
  parseAddress,
  provinceIndex,
  type ParsedAddress,
  type ProvinceIndex,
} from '../normalize/address'
import { defaultGazetteer, placeTarget, type Gazetteer } from './place'
import { isCommonRoad, roadQuery } from './road'
import { readStreet } from './street'
import { venueNameQuery } from './venue-name'

/*
 * Vietnamese addresses made ready for a geocoder (ADR 0037, 0098). `parseAddress` already reads
 * the markers and their abbreviations (P., Q., TP., TX., H., TT.) and maps a former province to
 * the current one (2025 merger, ADR 0035); street.ts reads the house number and the road. Here
 * wards and districts written without a marker are recognised by the official lists, and the
 * queries name the wards of today, because the map no longer has the former ones.
 */

export type GeocodeAddress = {
  /** The address as given. */
  raw: string
  /** First house number of a range or alley ("12" from "12-14", "12/3A", "hem 12"). */
  houseNumber: string | null
  /** Road name without house number or alley marker, as written. */
  road: string | null
  /** The house stands in an alley off the road ("12/3A", "hem 12"), not at the number itself. */
  alley: boolean
  /** In an alley of an alley ("53/564/32"): no pin for it can be exact. */
  deep: boolean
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

let shared: { index: ProvinceIndex; areas: Area[] } | null = null
const defaults = () => {
  if (!shared) {
    const areas = loadAreas()
    shared = { areas, index: provinceIndex(areas) }
  }
  return shared
}

/**
 * "Quan Hoa, Cau Giay, Ha Noi": a ward and a district without their markers. Only the last
 * segments count, only names the official lists know, and never the first segment, which is the
 * street.
 */
function unmarkedUnits(p: ParsedAddress, g: Gazetteer): ParsedAddress {
  if (!p.provinceId || !p.street) return p
  const segs = p.street.split(/\s*,\s*/)
  const out = { ...p }
  const last = () => (segs.length > 1 ? segs.at(-1)! : null)
  let s = last()
  if (!out.district && s && !/^\d/.test(s) && g.district(p.provinceId, s).length > 0) {
    out.district = s
    segs.pop()
  }
  s = last()
  if (!out.ward && s && !/^\d/.test(s)) {
    const t = placeTarget({ provinceId: p.provinceId, ward: s, district: out.district }, g)
    if (t?.basis === 'ward') {
      out.ward = s
      segs.pop()
    }
  }
  out.street = segs.join(', ')
  return out
}

/** Normalizes an address for geocoding. Unknown parts stay null; nothing is invented. */
export function normalizeAddress(
  raw: string,
  opts: { index?: ProvinceIndex; areas?: Area[] } = {},
): GeocodeAddress {
  const d = opts.index && opts.areas ? { index: opts.index, areas: opts.areas } : defaults()
  const p = unmarkedUnits(parseAddress(raw, d.index), defaultGazetteer())
  const street = readStreet(p.street)
  const area = p.provinceId ? findArea(d.areas, p.provinceId) : null
  return {
    raw,
    houseNumber: street.houseNumber,
    road: street.road,
    alley: street.alley,
    deep: street.deep,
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

const isNumber = (s: string) => /^\d+$/.test(s.trim())
const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ')
const unique = (list: GeocodeQuery[]) => {
  const seen = new Set<string>()
  return list.filter((x) => {
    const k = addressKey(x.q)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/**
 * The query ladder, most precise first and at most four rungs (ADR 0098): the venue by name, the
 * house on its road, the same without the ward, the ward. Every rung names the province; an address without one gets no query.
 *
 * Where the address's ward became one present ward, that name is asked for. A ward that was
 * split, or only a district, is left out instead of guessed: the judging knows where the hit
 * must lie. Identical queries are dropped.
 */
export function geocodeQueries(
  a: GeocodeAddress,
  venueName?: string | null,
  g: Gazetteer = defaultGazetteer(),
): GeocodeQuery[] {
  if (a.foreign || !a.provinceName) return []
  const province = a.provinceName
  const target = placeTarget(a, g)
  const names = target?.codes.map((c) => g.units.get(c)!.name) ?? []
  const only =
    names.length === 1
      ? names[0]!
      : // One of the wards it was split into kept its name: the likeliest.
        (names.find((n) => a.ward && addressKey(n) === addressKey(a.ward)) ?? null)
  const namedWard = a.ward && !a.wardNumbered ? a.ward : null
  const district = a.district
    ? isNumber(a.district)
      ? `${vocab.query.numberedDistrict} ${a.district.trim()}`
      : a.district
    : null
  const name = venueName?.trim()
  const out: GeocodeQuery[] = []
  // Without a target nothing precise can be accepted, so nothing precise is asked.
  if (target) {
    if (name) {
      const near = only ?? namedWard ?? (district && !isNumber(a.district!) ? district : null)
      out.push({ q: join(venueNameQuery(name), near, province), kind: 'poi', level: 'house' })
    }
    // Only a house is asked for: a road alone lies within 500 m of the venue half the time.
    if (a.houseNumber && a.road && !a.deep && !isCommonRoad(a.road)) {
      const house = `${a.houseNumber} ${roadQuery(a.road)}`
      const near = only ?? district
      if (near) out.push({ q: join(house, near, province), kind: 'address', level: 'house' })
      out.push({ q: join(house, province), kind: 'address', level: 'house' })
    }
  }
  if (only ?? namedWard) {
    out.push({ q: join(only ?? namedWard, province), kind: 'address', level: 'ward' })
  } else if (district) {
    out.push({ q: join(district, province), kind: 'address', level: 'district' })
  }
  return unique(out)
}

/**
 * The queries of the first version (ADR 0037). Asked no more; their answers are in the cache, and
 * judging again reads them from there.
 */
export function formerGeocodeQueries(a: GeocodeAddress, venueName?: string | null): GeocodeQuery[] {
  if (a.foreign || !a.provinceName) return []
  const province = a.provinceName
  const district = a.district
    ? isNumber(a.district)
      ? `${vocab.query.numberedDistrict} ${a.district.trim()}`
      : a.district
    : null
  const ward = a.ward
    ? a.wardNumbered
      ? district && `${vocab.query.numberedWard} ${a.ward.trim()}, ${district}`
      : a.ward
    : null
  const out: GeocodeQuery[] = []
  const name = venueName?.trim()
  const namedDistrict = a.district && !isNumber(a.district) ? a.district : null
  const near = a.ward && !a.wardNumbered ? a.ward : namedDistrict
  if (name) out.push({ q: join(name, near, province), kind: 'poi', level: 'house' })
  const place = ward ?? district
  if (a.road && place) {
    if (a.houseNumber)
      out.push({
        q: join(`${a.houseNumber} ${a.road}`, place, province),
        kind: 'address',
        level: 'house',
      })
    out.push({ q: join(a.road, place, province), kind: 'address', level: 'street' })
  }
  if (ward && !a.wardNumbered) out.push({ q: join(ward, province), kind: 'address', level: 'ward' })
  if (district) out.push({ q: join(district, province), kind: 'address', level: 'district' })
  return unique(out)
}
