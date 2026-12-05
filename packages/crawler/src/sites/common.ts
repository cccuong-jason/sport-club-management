import type { Area } from '../area'
import { addressKey } from '../normalize/address'

/*
 * Matching a directory's place labels ("Ho Chi Minh", "Quan 7", "Thanh pho Thu Duc", written
 * with diacritics) against an area: province names, former provinces, localities.
 */

const UNIT_PREFIX = /^(?:tinh|thanh pho|tp|quan|huyen|thi xa|tx|q|h)\s+/

/** A place name reduced for comparison: folded, punctuation gone, unit word dropped. */
export const placeKey = (s: string) => {
  const k = addressKey(s)
  const stripped = k.replace(UNIT_PREFIX, '')
  // "Quan 7" keeps its word: the number alone would match every "7".
  return /^\d+$/.test(stripped) ? k.replace(/^q\s+/, 'quan ') : stripped
}

/** Every name the area's province goes by: current name, English name, former provinces. */
export function provinceNames(area: Area, province: Area | null): string[] {
  const p = area.kind === 'district' ? province : area
  if (!p) return []
  return [p.name, ...(p.nameEn ? [p.nameEn] : []), ...p.legacyProvinces]
}

export function matchesProvince(label: string, area: Area, province: Area | null): boolean {
  const k = placeKey(label)
  return provinceNames(area, province).some((n) => placeKey(n) === k)
}

/**
 * For a district area, whether a district label is one of its localities; a province area
 * takes every district.
 */
export function matchesLocality(label: string | null, area: Area): boolean {
  if (area.kind !== 'district') return true
  if (!label) return false
  const k = placeKey(label)
  return area.localities.some((l) => placeKey(l) === k)
}

export const asString = (v: unknown, fallback: string) =>
  typeof v === 'string' && v ? v : fallback
export const asInt = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback
