import { fold } from '../text'
import { M_PER_DEG_LAT } from '../osm-extract/geometry'
import type { OverturePlace } from './provider'

/*
 * One venue often has several records in a release: old pages of the same place, with the same
 * name and address but a pin somewhere else (ADR 0073). The venue matcher joins pins up to 400 m
 * apart and rightly never merges precise pins kilometres apart, so these would be published
 * twice. Within one source we can say more: the same name in the same province with the same
 * address, or with a shared number, is one place. Pure.
 */

/** With a shared number but different addresses: two branches may have one hotline. */
const MAX_APART_M = 3000

export const textKey = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

type Place = Pick<
  OverturePlace,
  'id' | 'name' | 'provinceId' | 'address' | 'phones' | 'lat' | 'lng' | 'website' | 'socialPage'
>

function apartM(a: Place, b: Place): number {
  const kx = M_PER_DEG_LAT * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot((a.lat - b.lat) * M_PER_DEG_LAT, (a.lng - b.lng) * kx)
}

/** Two records with one name in one province. */
function samePlace(a: Place, b: Place): boolean {
  if (a.address && b.address && textKey(a.address) === textKey(b.address)) return true
  if (!a.phones.some((p) => b.phones.includes(p))) return false
  return !a.address || !b.address || apartM(a, b) <= MAX_APART_M
}

/**
 * The record to keep: the one that says more. Confidence does not count, because it moves every
 * month and the venue would change its id with it.
 */
const byWorth = (a: Place, b: Place) =>
  Number(b.address !== null) - Number(a.address !== null) ||
  Number(b.phones.length > 0) - Number(a.phones.length > 0) ||
  Number(b.website !== null) - Number(a.website !== null) ||
  (a.id < b.id ? -1 : 1)

/** The places without repeats, and the records left out. */
export function withoutDuplicates<T extends Place>(
  places: readonly T[],
): { places: T[]; duplicates: T[] } {
  const named = new Map<string, T[]>()
  for (const p of places) {
    const k = `${p.provinceId}|${textKey(p.name)}`
    const group = named.get(k)
    if (group) group.push(p)
    else named.set(k, [p])
  }
  const duplicates: T[] = []
  for (const group of named.values()) {
    const kept: T[] = []
    for (const p of [...group].sort(byWorth)) {
      if (kept.some((k) => samePlace(k, p))) duplicates.push(p)
      else kept.push(p)
    }
  }
  const out = new Set(duplicates)
  return { places: places.filter((p) => !out.has(p)), duplicates }
}

/**
 * The name without the address behind it ("Pitch X7, Street 2, District, City"): cut at the
 * first comma or bracket when at least four words follow and two thirds of them are in the
 * record's own address. Anything less is left as written.
 */
export function withoutAddress(name: string, address: string | null): string {
  const at = name.search(/[,(]/)
  if (at <= 0 || !address) return name
  const tail = textKey(name.slice(at)).split(' ')
  const known = new Set(textKey(address).split(' '))
  const repeated = tail.filter((w) => known.has(w)).length
  return tail.length >= 4 && repeated / tail.length >= 2 / 3 ? name.slice(0, at).trim() : name
}
