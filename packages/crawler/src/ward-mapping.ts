import { z } from 'zod'
import mappingJson from '../config/ward-mapping.json'
import { addressKey } from './normalize/address'
import { loadWards, type WardUnit } from './wards'

/*
 * Former wards, communes and towns and the unit each became on 1 July 2025 (ADR 0047), parsed
 * from the National Assembly Standing Committee resolutions 1654/NQ-UBTVQH15 to
 * 1687/NQ-UBTVQH15 (config/ward-mapping.json, rebuilt by scripts/build-ward-mapping.mjs).
 * An address still written in the old form ("Phuong 7, Quan 3") names one of these; when the
 * whole of it went into one new unit, the mapping places the venue there. A former unit split
 * between several new ones is on the review list and never answers: only the pin could tell.
 */

const FormerKind = z.enum(['ward', 'commune', 'town', 'special_zone', 'district'])
export type FormerKind = z.infer<typeof FormerKind>

const ProvinceRef = z.string().regex(/^[a-z0-9-]{2,64}$/)
const Resolution = z.string().regex(/^\d+\/NQ-UBTVQH1[56]$/)
const Code = z.string().regex(/^\d{5}$/)

const WardMappingConfig = z.object({
  source: z.object({
    name: z.string().min(1),
    gazette: z.url(),
    resolutions: z.record(z.string(), z.url()),
    licence: z.string().min(1),
  }),
  counts: z.record(
    ProvinceRef,
    z.object({ stated: z.number().int(), parsed: z.number().int(), official: z.number().int() }),
  ),
  rows: z.array(
    z.tuple([
      Resolution,
      ProvinceRef,
      FormerKind,
      z.string().min(1),
      z.string().min(1).nullable(),
      z.enum(['whole', 'part']),
      Code,
    ]),
  ),
  review: z.array(
    z.tuple([ProvinceRef, FormerKind, z.string().min(1), z.string().nullable(), z.array(Code)]),
  ),
})

export type WardMappingSource = z.infer<typeof WardMappingConfig>['source']

export type FormerUnit = {
  provinceId: string
  kind: FormerKind
  /** As the resolution writes it, without its kind ("7", "Ben Nghe" with diacritics). */
  name: string
  /** The former district as the resolution writes it ("Quan 3"), when it names one. */
  district: string | null
}

export type WardMappingRow = FormerUnit & {
  resolution: string
  share: 'whole' | 'part'
  /** GSO code of the current unit. */
  code: string
}

export function loadWardMapping(json: unknown = mappingJson) {
  const c = WardMappingConfig.parse(json)
  return {
    source: c.source,
    counts: c.counts,
    rows: c.rows.map(
      ([resolution, provinceId, kind, name, district, share, code]): WardMappingRow => ({
        resolution,
        provinceId,
        kind,
        name,
        district,
        share,
        code,
      }),
    ),
    review: c.review.map(([provinceId, kind, name, district, codes]) => ({
      provinceId,
      kind,
      name,
      district,
      codes,
    })),
  }
}

const DISTRICT_MARKER = /^(?:quan|huyen|thi xa|thanh pho|tp|tx|q|h)\s+/

/** "Quan 03", "Q.3", "quan 3" -> "3"; "huyen Cu Chi" -> "cu chi". Leading zeros dropped. */
export const districtKey = (s: string) => numberKey(addressKey(s).replace(DISTRICT_MARKER, ''))
const numberKey = (k: string) => k.replace(/\b0+(\d)/g, '$1')
const nameKey = (s: string) => numberKey(addressKey(s))

type Former = FormerUnit & { codes: Set<string>; split: boolean; resolution: string }

export type WardMapping = {
  /**
   * Every former ward, commune or town of this name in the province, with all the present units
   * that took over its land (several when it was split). It decides nothing: a caller that has a
   * pin may check it against them (ADR 0098).
   */
  formers(provinceId: string, ward: string): { district: string | null; codes: string[] }[]
  /**
   * The current unit a former ward, commune or town became, from an address's ward and former
   * district (both as written, without markers). Null when the name is unknown, when it fits
   * several former units (a numbered ward without its district, a name in two districts), or
   * when that unit was split between new ones.
   */
  lookup(
    provinceId: string,
    ward: string,
    district: string | null,
  ): { unit: WardUnit; resolution: string } | null
  readonly size: number
}

export function wardMapping(
  data: ReturnType<typeof loadWardMapping> = loadWardMapping(),
  units: readonly WardUnit[] = loadWards().units,
): WardMapping {
  const byCode = new Map(units.map((u) => [u.code, u]))
  const formers = new Map<string, Former>()
  for (const r of data.rows) {
    const k = [
      r.provinceId,
      r.kind,
      nameKey(r.name),
      r.district ? districtKey(r.district) : '',
    ].join('|')
    const f = formers.get(k)
    if (f) {
      f.codes.add(r.code)
      f.split ||= r.share === 'part'
    } else {
      formers.set(k, { ...r, codes: new Set([r.code]), split: r.share === 'part' })
    }
  }
  for (const r of data.review) {
    const k = [
      r.provinceId,
      r.kind,
      nameKey(r.name),
      r.district ? districtKey(r.district) : '',
    ].join('|')
    const f = formers.get(k)
    if (f) f.split = true
  }
  const byName = new Map<string, Former[]>()
  for (const f of formers.values()) {
    if (f.kind === 'district') continue // a whole district: not what a ward field names
    const k = `${f.provinceId}|${nameKey(f.name)}`
    const list = byName.get(k)
    if (list) list.push(f)
    else byName.set(k, [f])
  }
  // The review list names every target of a split unit, also where a row was merged away.
  for (const r of data.review) {
    for (const f of byName.get(`${r.provinceId}|${nameKey(r.name)}`) ?? []) {
      const same = (f.district ? districtKey(f.district) : '') === districtKey(r.district ?? '')
      if (f.kind === r.kind && same) for (const c of r.codes) f.codes.add(c)
    }
  }
  return {
    size: formers.size,
    formers(provinceId, ward) {
      return (byName.get(`${provinceId}|${nameKey(ward)}`) ?? []).map((f) => ({
        district: f.district,
        codes: [...f.codes].sort(),
      }))
    },
    lookup(provinceId, ward, district) {
      const all = byName.get(`${provinceId}|${nameKey(ward)}`)
      if (!all) return null
      let found = all
      if (all.length > 1) {
        // The resolutions write the district after a name that occurs twice in the province.
        // An address's district picks the qualified one; a district that matches none leaves
        // only an unqualified unit, and only when it is the one unit without a district.
        const d = district ? districtKey(district) : null
        const same = d ? all.filter((f) => f.district && districtKey(f.district) === d) : []
        const bare = all.filter((f) => !f.district)
        found = same.length ? same : d && bare.length === 1 ? bare : []
      }
      if (found.length !== 1) return null
      const f = found[0]!
      if (f.split || f.codes.size !== 1) return null
      const unit = byCode.get([...f.codes][0]!)
      return unit ? { unit, resolution: f.resolution } : null
    },
  }
}
