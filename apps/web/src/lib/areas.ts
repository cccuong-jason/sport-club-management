import type { Point } from './distance'
import { MAP_CITIES } from './games-map'

/*
 * The areas a player can measure from without sharing a position (ADR 0062): the big cities, then
 * their wards that have pitches in the directory. Pure.
 */

export type Area = Point & {
  name: string
  /** Only for an area of the drawn cities (lib/cities.ts), which games are matched by. */
  id?: string
}
/** A city or province: its own centre is the first choice, then its wards by name. */
export type AreaGroup = { id: string; name: string; areas: Area[] }

type Ward = { provinceId: string; name: string; location: Point }

/** Three decimals, like a position: an area's centre is no more precise than that. */
const r3 = (n: number) => Math.round(n * 1000) / 1000

export function groupAreas(
  wards: readonly Ward[],
  provinceName: (id: string) => string,
  locale: string,
): AreaGroup[] {
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, locale, { numeric: true })
  const wardsOf = (id: string): Area[] =>
    wards
      .filter((w) => w.provinceId === id)
      .map((w) => ({ name: w.name, lat: r3(w.location.lat), lng: r3(w.location.lng) }))
      .sort(byName)
  const cities = MAP_CITIES.map(({ id, centre }) => {
    const name = provinceName(id)
    return { id, name, areas: [{ name, lat: r3(centre.lat), lng: r3(centre.lng) }, ...wardsOf(id)] }
  })
  const known = new Set<string>(MAP_CITIES.map((c) => c.id))
  const others = [...new Set(wards.map((w) => w.provinceId))]
    .filter((id) => !known.has(id))
    .map((id) => ({ id, name: provinceName(id), areas: wardsOf(id) }))
    .sort(byName)
  return [...cities, ...others]
}
