import { findArea, loadAreas, type Area } from '../area'
import { parseAddress } from '../normalize/address'
import { placeKey, provinceNames } from './common'

/*
 * Does a directory's map pin agree with the province its address states (ADR 0089)? Directories
 * file some venues under a province hundreds of km from their pin. One of the two is wrong and
 * the page does not say which, so such a page is not read.
 */

/** Area boxes are approximations; islands and edges lie outside them. */
const MARGIN_KM = 30
const KM_PER_DEG = 111

let areas: Area[] | null = null
let names: Set<string> | null = null
const allAreas = () => (areas ??= loadAreas())

/** The province id an address states by name; null when it is only guessed from a district. */
export function statedProvince(address: string): string | null {
  names ??= new Set(
    allAreas()
      .filter((a) => a.kind !== 'district')
      .flatMap((a) => provinceNames(a, null).map(placeKey)),
  )
  const parts = address.split(',').map(placeKey)
  return parts.some((p) => names!.has(p)) ? parseAddress(address).provinceId : null
}

function kmOutside(area: Area, at: { lat: number; lng: number }): number {
  const { south, west, north, east } = area.bbox
  const dLat = Math.max(south - at.lat, 0, at.lat - north)
  const dLng = Math.max(west - at.lng, 0, at.lng - east)
  return Math.hypot(dLat, dLng) * KM_PER_DEG
}

export function pinContradicts(
  address: string,
  at: { lat: number; lng: number } | null | undefined,
): boolean {
  const province = at ? statedProvince(address) : null
  const area = province ? findArea(allAreas(), province) : null
  return !!area && !!at && kmOutside(area, at) > MARGIN_KM
}
