import type { VenueCandidate } from '@scm/contract'
import type { Area } from './area'
import { parseAddress, type ProvinceIndex } from './normalize/address'
import { placeKey } from './sites/common'
import type { GateResult } from './vietnam'

/*
 * The second scope gate: a run crawls one area, so a candidate placed elsewhere is dropped with
 * `outside_area` (the run of that other area finds it). Directory listings and "top N" articles
 * cover a whole province or the whole country, which is why this exists.
 *
 *   - A map pin decides when there is one: inside the area's box widened by `marginKm` (boxes
 *     are approximations), else outside.
 *   - Without a pin, the address does: another province is outside. For a district area, a
 *     district that is not one of its localities is outside, and so is an address in a former
 *     province merged into this one in 2025 (district areas lie in the province's core).
 *   - A candidate that cannot be placed is kept: ingest decides with what it has.
 */

export const AREA_GATE = { marginKm: 1.5 } as const

const KM_PER_DEG_LAT = 111.32

function insideBox(area: Area, lat: number, lng: number, marginKm: number): boolean {
  const { south, west, north, east } = area.bbox
  const dLat = marginKm / KM_PER_DEG_LAT
  const dLng = marginKm / (KM_PER_DEG_LAT * Math.cos((((south + north) / 2) * Math.PI) / 180))
  return lat >= south - dLat && lat <= north + dLat && lng >= west - dLng && lng <= east + dLng
}

/** District names compared without their marker; a bare number is an urban district. */
const districtKey = (s: string) => {
  const k = placeKey(s.trim())
  return /^\d+$/.test(k) ? `quan ${k}` : k
}

export function areaGate(
  candidate: VenueCandidate,
  area: Area,
  opts: { marginKm?: number; index?: ProvinceIndex; province?: Area | null } = {},
): GateResult {
  const marginKm = opts.marginKm ?? AREA_GATE.marginKm
  const pins = candidate.observations
    .filter((o) => o.field === 'location')
    .map((o) => o.value as { lat: number; lng: number })
  if (pins.length) {
    return pins.some((p) => insideBox(area, p.lat, p.lng, marginKm))
      ? { ok: true }
      : { ok: false, reason: 'outside_area' }
  }
  const provinceId = area.kind === 'district' ? area.province : area.id
  const addresses = candidate.observations
    .filter((o) => o.field === 'address' && typeof o.value === 'string')
    .map((o) => ({ raw: o.value as string, parsed: parseAddress(o.value as string, opts.index) }))
    .filter((a) => a.parsed.provinceId !== null)
  if (addresses.length === 0 || provinceId === null) return { ok: true }
  const here = addresses.filter((a) => a.parsed.provinceId === provinceId)
  if (here.length === 0) return { ok: false, reason: 'outside_area' }
  if (area.kind !== 'district') return { ok: true }

  // District names as written, with or without their marker ("Quan 7", "Binh Tan").
  const ours = new Set(area.localities.map(districtKey))
  const theirs = new Set(
    (opts.province?.localities ?? []).map(districtKey).filter((k) => !ours.has(k)),
  )
  let outside = 0
  for (const { raw, parsed } of here) {
    const keys = [
      ...(parsed.district ? [districtKey(parsed.district)] : []),
      ...raw.split(',').map((part) => districtKey(part)),
    ]
    // Evidence for this area wins: "Tan Phu, Quan 7" is a ward of District 7, not the district.
    if (keys.some((k) => ours.has(k))) return { ok: true }
    if (
      parsed.legacyProvince !== null ||
      parsed.district !== null ||
      keys.some((k) => theirs.has(k))
    )
      outside++
  }
  return outside === here.length ? { ok: false, reason: 'outside_area' } : { ok: true }
}
