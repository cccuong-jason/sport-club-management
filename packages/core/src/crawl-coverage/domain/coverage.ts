import type { SourceKind } from '@scm/contract'
import { canonicalJson } from '../../venue-truth/domain/normalize'

/*
 * Coverage (ADR 0036): per venue, which facts we have, how precise its pin is, which province
 * it is in and which sources know it; then counts per (province, source) and the overlap
 * between sources. Pure: the refresh job computes rows here and the database aggregates them;
 * aggregateCoverage() is the reference the SQL aggregation is tested against.
 */

export const LOCATION_PRECISIONS = ['none', 'precise', 'approximate', 'coarse', 'unknown'] as const
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number]

export const PROVINCE_BASES = ['address', 'location', 'none'] as const
export type ProvinceBasis = (typeof PROVINCE_BASES)[number]

/** Pins within this many metres are precise; within the second, approximate; beyond, coarse. */
export const PRECISION_M = { precise: 100, approximate: 1_000 } as const

export const UNKNOWN_PROVINCE = 'unknown'
export const ALL = '*'

/** Fields a source can contribute, as stored in venue_coverage_sources. */
export const CONTRIBUTED = ['price', 'phone', 'zalo', 'location', 'opening_hours', 'photo'] as const
export type ContributedField = (typeof CONTRIBUTED)[number]

export type ProvinceAssignment = { provinceId: string; basis: 'address' | 'location' }

/**
 * Places a venue and names its sources. The worker builds it from the crawler's address
 * parser, the province areas and the source registry; tests pass simple ones.
 */
export type CoverageClassifier = {
  provinceOf(input: {
    address: string | null
    location: { lat: number; lng: number } | null
  }): ProvinceAssignment | null
  labelOf(source: SourceKind, host: string | null): string
}

export type VenueCoverageInput = {
  venueId: string
  status: string
  /** `generated`: no source named the venue (ADR 0040). Absent means observed. */
  nameSource?: 'observed' | 'generated'
  /** The venue's computed facts (venue_facts), one entry per fact key. */
  facts: readonly { field: string; value: unknown }[]
  /** Its references (venue_sources). */
  references: readonly { source: SourceKind; host: string | null }[]
  /** Distinct (field, source, host) of its observations. */
  contributions: readonly { field: string; source: SourceKind; host: string | null }[]
}

export type VenueCoverage = {
  venueId: string
  provinceId: string
  provinceBasis: ProvinceBasis
  hasPrice: boolean
  hasPhone: boolean
  hasZalo: boolean
  locationPrecision: LocationPrecision
  hasHours: boolean
  photoCount: number
  venueStatus: string
  sourceCount: number
  nameSource: 'observed' | 'generated'
  sources: SourceContribution[]
}

export type SourceContribution = {
  sourceLabel: string
  gavePrice: boolean
  gavePhone: boolean
  gaveZalo: boolean
  gaveLocation: boolean
  gaveHours: boolean
  gavePhoto: boolean
}

const LABEL = /^[a-z][a-z0-9_]{1,40}$/
const PROVINCE = /^[a-z0-9][a-z0-9-]{0,63}$/

type Location = { lat: number; lng: number; accuracyM: number | null }

function asLocation(v: unknown): Location | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.lat !== 'number' || typeof o.lng !== 'number') return null
  if (!Number.isFinite(o.lat) || !Number.isFinite(o.lng)) return null
  const acc = typeof o.accuracyM === 'number' && Number.isFinite(o.accuracyM) ? o.accuracyM : null
  return { lat: o.lat, lng: o.lng, accuracyM: acc }
}

/** How precise a location fact is, from its stated accuracy. */
export function locationPrecision(value: unknown): LocationPrecision {
  const loc = asLocation(value)
  if (!loc) return 'none'
  if (loc.accuracyM === null || loc.accuracyM < 0) return 'unknown'
  if (loc.accuracyM <= PRECISION_M.precise) return 'precise'
  if (loc.accuracyM <= PRECISION_M.approximate) return 'approximate'
  return 'coarse'
}

/**
 * Default source labels: a directory site is named by the registry id whose host it is on
 * (`hosts`: bare host -> registry id); every other source by its kind. A label that is not
 * a valid slug falls back to the kind.
 */
export function sourceLabeler(hosts: Readonly<Record<string, string>> = {}) {
  return (source: SourceKind, host: string | null): string => {
    if (source === 'directory_site' && host) {
      const bare = host.toLowerCase().replace(/^www\./, '')
      const id = hosts[bare]
      if (id && LABEL.test(id)) return id
    }
    return source
  }
}

/** Host of an http(s) URL, lower case without `www.`; null otherwise. */
export function hostOfRef(ref: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:@]+)/i.exec(ref.trim())
  return m ? m[1]!.toLowerCase().replace(/^www\./, '') : null
}

const CONTRIBUTION_FLAG: Record<ContributedField, keyof Omit<SourceContribution, 'sourceLabel'>> = {
  price: 'gavePrice',
  phone: 'gavePhone',
  zalo: 'gaveZalo',
  location: 'gaveLocation',
  opening_hours: 'gaveHours',
  photo: 'gavePhoto',
}

const isContributed = (f: string): f is ContributedField =>
  (CONTRIBUTED as readonly string[]).includes(f)

/** One venue's coverage row and its per-source rows (sorted by label). */
export function venueCoverage(input: VenueCoverageInput, c: CoverageClassifier): VenueCoverage {
  const has = (field: string) => input.facts.some((f) => f.field === field)
  const first = (field: string) => input.facts.find((f) => f.field === field)?.value
  const address = first('address')
  const location = asLocation(first('location'))
  const placed = c.provinceOf({
    address: typeof address === 'string' && address.trim() ? address : null,
    location: location ? { lat: location.lat, lng: location.lng } : null,
  })
  const province =
    placed && PROVINCE.test(placed.provinceId) && placed.provinceId !== UNKNOWN_PROVINCE
      ? placed
      : null

  const bySource = new Map<string, SourceContribution>()
  const touch = (label: string) => {
    const safe = LABEL.test(label) ? label : 'other'
    let row = bySource.get(safe)
    if (!row) {
      row = {
        sourceLabel: safe,
        gavePrice: false,
        gavePhone: false,
        gaveZalo: false,
        gaveLocation: false,
        gaveHours: false,
        gavePhoto: false,
      }
      bySource.set(safe, row)
    }
    return row
  }
  for (const r of input.references) touch(c.labelOf(r.source, r.host))
  for (const o of input.contributions) {
    const row = touch(c.labelOf(o.source, o.host))
    if (isContributed(o.field)) row[CONTRIBUTION_FLAG[o.field]] = true
  }
  const sources = [...bySource.values()].sort((a, b) => a.sourceLabel.localeCompare(b.sourceLabel))

  return {
    venueId: input.venueId,
    provinceId: province?.provinceId ?? UNKNOWN_PROVINCE,
    provinceBasis: province?.basis ?? 'none',
    hasPrice: has('price'),
    hasPhone: has('phone'),
    hasZalo: has('zalo'),
    locationPrecision: locationPrecision(first('location')),
    hasHours: has('opening_hours'),
    photoCount: input.facts.filter((f) => f.field === 'photo').length,
    venueStatus: input.status,
    sourceCount: sources.length,
    nameSource: input.nameSource ?? 'observed',
    sources,
  }
}

/** A stable digest of a row: the refresh skips venues whose digest did not change. */
export function coverageDigest(row: VenueCoverage): string {
  return canonicalJson(row)
}

// ---- aggregation (the reference for the SQL in the repository) ---------------------------

export type CoverageCounts = {
  venues: number
  withPrice: number
  withPhone: number
  withZalo: number
  withLocation: number
  locationPrecise: number
  locationApproximate: number
  locationCoarse: number
  locationUnknown: number
  withHours: number
  withPhotos: number
  verified: number
  multiSource: number
  /** '*' rows: venues only one source knows. Source rows: venues only this source knows. */
  uniqueVenues: number
  placedByAddress: number
  placedByLocation: number
  /** Venues no source named, shown under a generated label (ADR 0040). */
  generatedNames: number
}

export type CoverageStat = CoverageCounts & { provinceId: string; sourceLabel: string }
export type OverlapStat = { provinceId: string; sourceA: string; sourceB: string; venues: number }

export const emptyCounts = (): CoverageCounts => ({
  venues: 0,
  withPrice: 0,
  withPhone: 0,
  withZalo: 0,
  withLocation: 0,
  locationPrecise: 0,
  locationApproximate: 0,
  locationCoarse: 0,
  locationUnknown: 0,
  withHours: 0,
  withPhotos: 0,
  verified: 0,
  multiSource: 0,
  uniqueVenues: 0,
  placedByAddress: 0,
  placedByLocation: 0,
  generatedNames: 0,
})

function addVenue(c: CoverageCounts, v: VenueCoverage, s: SourceContribution | null) {
  c.venues++
  const price = s ? s.gavePrice : v.hasPrice
  const phone = s ? s.gavePhone : v.hasPhone
  const zalo = s ? s.gaveZalo : v.hasZalo
  const hours = s ? s.gaveHours : v.hasHours
  const photos = s ? s.gavePhoto : v.photoCount > 0
  const located = s
    ? s.gaveLocation && v.locationPrecision !== 'none'
    : v.locationPrecision !== 'none'
  if (price) c.withPrice++
  if (phone) c.withPhone++
  if (zalo) c.withZalo++
  if (hours) c.withHours++
  if (photos) c.withPhotos++
  if (located) {
    c.withLocation++
    if (v.locationPrecision === 'precise') c.locationPrecise++
    else if (v.locationPrecision === 'approximate') c.locationApproximate++
    else if (v.locationPrecision === 'coarse') c.locationCoarse++
    else c.locationUnknown++
  }
  if (v.venueStatus === 'verified') c.verified++
  if (v.sourceCount > 1) c.multiSource++
  if (v.sourceCount === 1) c.uniqueVenues++
  if (v.provinceBasis === 'address') c.placedByAddress++
  if (v.provinceBasis === 'location') c.placedByLocation++
  if (v.nameSource === 'generated') c.generatedNames++
}

/**
 * Counts per (province, source label) and per province with every source ('*'), each also
 * nationwide ('*'), plus the overlap of every pair of labels per province and nationwide.
 * Source rows count what that source gave: its price, its phone; the venue's pin precision
 * when the source gave a location.
 */
export function aggregateCoverage(rows: readonly VenueCoverage[]): {
  stats: CoverageStat[]
  overlap: OverlapStat[]
} {
  const stats = new Map<string, CoverageStat>()
  const overlap = new Map<string, OverlapStat>()
  const stat = (provinceId: string, sourceLabel: string) => {
    const k = `${provinceId}\u0000${sourceLabel}`
    let s = stats.get(k)
    if (!s) {
      s = { provinceId, sourceLabel, ...emptyCounts() }
      stats.set(k, s)
    }
    return s
  }
  // The nationwide total always exists (zero venues included), like SQL's empty grouping set.
  stat(ALL, ALL)
  for (const v of rows) {
    for (const p of [v.provinceId, ALL]) {
      addVenue(stat(p, ALL), v, null)
      for (const s of v.sources) addVenue(stat(p, s.sourceLabel), v, s)
      for (let i = 0; i < v.sources.length; i++) {
        for (let j = i + 1; j < v.sources.length; j++) {
          const [a, b] = [v.sources[i]!.sourceLabel, v.sources[j]!.sourceLabel].sort()
          const k = `${p}\u0000${a}\u0000${b}`
          const o = overlap.get(k) ?? { provinceId: p, sourceA: a!, sourceB: b!, venues: 0 }
          o.venues++
          overlap.set(k, o)
        }
      }
    }
  }
  const byKey =
    <T extends { provinceId: string }>(key: (t: T) => string) =>
    (a: T, b: T) =>
      key(a).localeCompare(key(b))
  return {
    stats: [...stats.values()].sort(byKey((s) => `${s.provinceId} ${s.sourceLabel}`)),
    overlap: [...overlap.values()].sort(byKey((o) => `${o.provinceId} ${o.sourceA} ${o.sourceB}`)),
  }
}
