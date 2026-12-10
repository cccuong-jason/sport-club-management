import { z } from 'zod'
import wardsJson from '../config/wards.json'
import { addressKey } from './normalize/address'
import { fold } from './text'

/*
 * The ward gazetteer (ADR 0046): the 3,321 wards, communes and special zones that replaced
 * the former districts and wards on 1 July 2025, from the official GSO code list
 * (config/wards.json, rebuilt by scripts/build-wards.mjs). It names current units only:
 * there is no mapping from former wards, and no outline, so it places a venue by what its
 * address writes, never by its pin.
 */

export const WardKind = z.enum(['ward', 'commune', 'special_zone'])
export type WardKind = z.infer<typeof WardKind>

export type WardUnit = {
  /** GSO code, five digits; stable across renames. */
  code: string
  /** Province id (config/areas.json). */
  provinceId: string
  kind: WardKind
  /** Official name without its kind ("Ben Thanh", with diacritics); data, may be Vietnamese. */
  name: string
}

const ProvinceRef = z.string().regex(/^[a-z0-9-]{2,64}$/)

const WardsConfig = z.object({
  source: z.object({
    name: z.string().min(1),
    url: z.url(),
    via: z.string().min(1),
    resolution: z.string().min(1),
    asOf: z.iso.date(),
    licence: z.string().min(1),
  }),
  units: z
    .array(z.tuple([z.string().regex(/^\d{5}$/), ProvinceRef, WardKind, z.string().min(1)]))
    .min(1)
    .refine((u) => new Set(u.map((r) => r[0])).size === u.length, 'Unit codes must be unique'),
})

export type WardsSource = z.infer<typeof WardsConfig>['source']

export function loadWards(json: unknown = wardsJson): { source: WardsSource; units: WardUnit[] } {
  const c = WardsConfig.parse(json)
  return {
    source: c.source,
    units: c.units.map(([code, provinceId, kind, name]) => ({ code, provinceId, kind, name })),
  }
}

/** As written, keeping diacritics: "Van Lang" and its accented twins stay apart. */
const exactKey = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

export type WardIndex = {
  /**
   * The unit an address's ward names: in the province when one is given, else anywhere in the
   * country, by the accent-folded name; where several units fold alike, only an accented
   * spelling that matches one of them exactly decides. A name that fits more than one unit
   * answers null (never a guess).
   */
  match(provinceId: string | null, written: string): WardUnit | null
  /** Units whose folded names collide inside their province (they need a longer slug). */
  ambiguous(unit: WardUnit): boolean
  readonly size: number
}

export function wardIndex(units: readonly WardUnit[] = loadWards().units): WardIndex {
  const exact = new Map<string, WardUnit[]>()
  const folded = new Map<string, WardUnit[]>()
  const add = (m: Map<string, WardUnit[]>, k: string, u: WardUnit) => {
    const list = m.get(k)
    if (list) list.push(u)
    else m.set(k, [u])
  }
  for (const u of units) {
    for (const scope of [u.provinceId, '*']) {
      add(exact, `${scope}|${exactKey(u.name)}`, u)
      add(folded, `${scope}|${addressKey(u.name)}`, u)
    }
  }
  const only = (list: WardUnit[] | undefined) => (list?.length === 1 ? list[0]! : null)
  return {
    size: units.length,
    match(provinceId, written) {
      const scope = provinceId ?? '*'
      const f = folded.get(`${scope}|${addressKey(written)}`)
      if (!f) return null
      if (f.length === 1) return f[0]!
      // Several units fold alike ("Thanh An" and its accented twin): only a spelling with
      // diacritics can tell them apart; an unaccented one may mean either.
      const key = exactKey(written)
      if (fold(key) === key) return null
      return only(exact.get(`${scope}|${key}`))
    },
    ambiguous(u) {
      return (folded.get(`${u.provinceId}|${addressKey(u.name)}`)?.length ?? 0) > 1
    },
  }
}
