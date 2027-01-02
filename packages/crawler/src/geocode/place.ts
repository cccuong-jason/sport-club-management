import vocab from '../../config/geocode.vi.json'
import districtsJson from '../../config/former-districts.json'
import { z } from 'zod'
import { addressKey } from '../normalize/address'
import { districtKey, wardMapping, type WardMapping } from '../ward-mapping'
import { loadWards, wardIndex, type WardIndex, type WardUnit } from '../wards'
import type { GeocodeHit } from './geocoder'

/*
 * Where an address can be (ADR 0098): the present wards that took over land of the ward it
 * names, or of its former district when it gives no ward we know. A pin outside them is wrong,
 * however well its words fit. The outlines decide; where OSM has not drawn a unit, the ward named
 * in the answer does; with neither, nothing precise is accepted.
 */

const Districts = z.object({
  rows: z.array(z.tuple([z.string(), z.string().min(1), z.array(z.string().regex(/^\d{5}$/))])),
})

export type Gazetteer = {
  units: ReadonlyMap<string, WardUnit>
  present: WardIndex
  mapping: WardMapping
  /** Present units on the land of a former district; empty when the name is unknown. */
  district(provinceId: string, name: string): string[]
}

export function gazetteer(json: unknown = districtsJson): Gazetteer {
  const units = loadWards().units
  const districts = new Map<string, Set<string>>()
  for (const [province, name, codes] of Districts.parse(json).rows) {
    const k = `${province}|${districtKey(name)}`
    const set = districts.get(k) ?? new Set<string>()
    for (const c of codes) set.add(c)
    districts.set(k, set)
  }
  return {
    units: new Map(units.map((u) => [u.code, u])),
    present: wardIndex(units),
    mapping: wardMapping(),
    district: (provinceId, name) => [
      ...(districts.get(`${provinceId}|${districtKey(name)}`) ?? []),
    ],
  }
}

let shared: Gazetteer | null = null
export const defaultGazetteer = () => (shared ??= gazetteer())

export type PlaceTarget = {
  /** GSO codes of the present units the place can be in. */
  codes: string[]
  /** What the codes come from: the ward the address names, or only its former district. */
  basis: 'ward' | 'district'
}

/**
 * The present units an address can mean, or null when it names none we know, or a ward that
 * could be several (a numbered ward without its district).
 */
export function placeTarget(
  a: { provinceId: string | null; ward: string | null; district: string | null },
  g: Gazetteer = defaultGazetteer(),
): PlaceTarget | null {
  if (!a.provinceId) return null
  const inDistrict = a.district ? g.district(a.provinceId, a.district) : []
  if (a.ward) {
    const formers = g.mapping.formers(a.provinceId, a.ward)
    const present = g.present.match(a.provinceId, a.ward)
    let codes: string[] = []
    if (a.district) {
      // The old form: the former ward of that district, else a present ward on its land.
      const key = districtKey(a.district)
      const named = formers.filter((f) => f.district && districtKey(f.district) === key)
      const near = formers.filter((f) => !f.district && f.codes.some((c) => inDistrict.includes(c)))
      codes = (named.length ? named : near).flatMap((f) => f.codes)
      if (codes.length === 0 && present && inDistrict.includes(present.code)) codes = [present.code]
    } else {
      // No district: today's form names a present ward, but people also just leave it out.
      if (present) codes.push(present.code)
      if (formers.length === 1) codes.push(...formers[0]!.codes)
    }
    if (codes.length > 0) return { codes: [...new Set(codes)].sort(), basis: 'ward' }
  }
  return inDistrict.length > 0 ? { codes: inDistrict.sort(), basis: 'district' } : null
}

type Point = { lat: number; lng: number }

/** The outlines of present units (map_areas, ADR 0067), behind an interface: no database here. */
export interface PlaceLocator {
  /**
   * For each point the metres to the nearest of the units (0 inside one), null when none of them
   * has an outline; and the units without one.
   */
  locate(
    points: readonly Point[],
    codes: readonly string[],
  ): Promise<{ distancesM: (number | null)[]; missing: string[] }>
}

/** No outlines at hand (a dry run): the names in the answer decide. */
export const noOutlines: PlaceLocator = {
  async locate(points, codes) {
    return { distancesM: points.map(() => null), missing: [...codes] }
  },
}

/**
 * How far outside its ward a pin may lie. Borders follow roads and canals: a house on the other
 * side of one has the same address road, OSM draws the line in the middle, and our outlines are
 * simplified by 8 m. Measured in ADR 0098.
 */
export const PLACE_MARGIN_M = 100

export type PlaceVerdict = {
  ok: boolean
  /** What decided: an outline, the ward named in the answer, or nothing could. */
  by: 'outline' | 'name' | 'none'
}

const WARD_PREFIX = new RegExp(
  `^(?:${vocab.wardMarkers
    .slice()
    .sort((a, b) => b.length - a.length)
    .join('|')})\\s+`,
)
export const wardKey = (s: string) => addressKey(s).replace(WARD_PREFIX, '')

/**
 * The wards an answer names. Nominatim puts a neighbourhood where a ward goes and leaves the ward
 * to the display name, so a name with the word for a ward wins over one without.
 */
function saidWards(hit: GeocodeHit): string[] {
  const all = [
    ...vocab.hitWardKeys.map((k) => hit.address[k]).filter((v): v is string => !!v),
    ...hit.displayName.split(',').filter((v) => WARD_PREFIX.test(addressKey(v))),
  ]
  const marked = all.filter((v) => WARD_PREFIX.test(addressKey(v)))
  return marked.length > 0 ? marked : all
}

/** Judges every hit's place at once (one read of the outlines). */
export async function judgePlaces(
  hits: readonly GeocodeHit[],
  target: PlaceTarget | null,
  locator: PlaceLocator,
  g: Gazetteer = defaultGazetteer(),
): Promise<PlaceVerdict[]> {
  if (!target || hits.length === 0) return hits.map(() => ({ ok: false, by: 'none' as const }))
  const { distancesM, missing } = await locator.locate(hits, target.codes)
  const names = new Set(missing.map((c) => addressKey(g.units.get(c)!.name)))
  return hits.map((hit, i) => {
    const d = distancesM[i] ?? null
    if (d !== null && d <= PLACE_MARGIN_M) return { ok: true, by: 'outline' }
    if (missing.length === 0) return { ok: false, by: 'outline' }
    // Only the units without an outline are left: does the answer name one of them?
    const said = saidWards(hit)
    if (said.length === 0) return { ok: false, by: 'none' }
    return { ok: said.some((v) => names.has(wardKey(v))), by: 'name' }
  })
}
