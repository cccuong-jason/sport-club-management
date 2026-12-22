import type { CourtCover, CourtSurface, VenueSport } from '@scm/contract'
import { detectSports } from '../normalize/sport'
import { fold } from '../text'
import type { ExtractVenue } from './cluster'
import { boxAreaM2, boxContains, boxDistanceM, combine } from './geometry'
import { compareRefs, type ExtractFeature } from './parse'
import { isDisused, namesOf, sportsOf, yesNo, type OsmTags } from './tags'

/*
 * Courts of the other sports in OpenStreetMap (ADR 0058), next to the football rules and
 * without touching them. Only something with a name becomes a venue: a generated label (ADR
 * 0040) says "football pitch", and the country's unnamed tennis and basketball courts are
 * mostly inside schools, hotels and housing estates. Courts mapped as private are left out.
 */

const OSM_SPORTS: Record<string, VenueSport> = {
  badminton: 'badminton',
  pickleball: 'pickleball',
  tennis: 'tennis',
  basketball: 'basketball',
  volleyball: 'volleyball',
  beachvolleyball: 'volleyball',
  table_tennis: 'table_tennis',
}

const OSM_SURFACES: Record<string, CourtSurface> = {
  artificial_turf: 'artificial_grass',
  grass: 'natural_grass',
  clay: 'clay',
  acrylic: 'acrylic',
  hard: 'hard_court',
  asphalt: 'hard_court',
  concrete: 'concrete',
  wood: 'wood',
  sand: 'sand',
  rubber: 'synthetic_mat',
}

const isPrivate = (t: OsmTags) => t.access === 'private' || t.access === 'no'

/** The non-football sports of an object: its sport tag, or its name when it has no such tag. */
export function courtSportsOf(tags: OsmTags): VenueSport[] {
  if (isPrivate(tags)) return []
  const tagged = sportsOf(tags)
  const found = tagged.length
    ? tagged.flatMap((s) => OSM_SPORTS[s] ?? [])
    : namesOf(tags)
        .flatMap(detectSports)
        .filter((s) => s !== 'football' && s !== 'futsal')
  return [...new Set(found)]
}

export const courtSurfaceOf = (tags: OsmTags): CourtSurface | null =>
  OSM_SURFACES[tags.surface ?? ''] ?? null

export function courtCoverOf(tags: OsmTags): CourtCover | null {
  if (yesNo(tags.indoor) || tags.building === 'sports_hall') return 'indoor'
  return yesNo(tags.covered) ? 'covered' : null
}

/** What the map says about one sport of a venue. */
export type OsmSport = {
  sport: VenueSport
  /** Courts drawn one by one; null when only the centre's tags name the sport. */
  courts: number | null
  surface: CourtSurface | null
  cover: CourtCover | null
}

const only = <T>(values: (T | null)[]): T | null => {
  const known = [...new Set(values)].filter((v): v is T => v !== null)
  return known.length === 1 ? known[0]! : null
}

export function sportsFrom(centre: OsmTags | null, courts: readonly OsmTags[]): OsmSport[] {
  const out = new Map<VenueSport, OsmTags[]>()
  for (const s of centre ? courtSportsOf(centre) : []) out.set(s, [])
  for (const c of courts) for (const s of courtSportsOf(c)) out.set(s, [...(out.get(s) ?? []), c])
  return [...out].map(([sport, own]) => ({
    sport,
    courts: own.length || null,
    surface: only(own.map(courtSurfaceOf)),
    cover: only((own.length ? own : centre ? [centre] : []).map(courtCoverOf)),
  }))
}

export type CourtStats = { courts: number; courtVenues: number; unnamedCourts: number }

/**
 * Adds the courts inside a football venue's sports centre to that venue, and makes venues of
 * named centres and named courts that hold no football. Returns every venue in ref order.
 */
export function addCourtVenues(
  features: readonly ExtractFeature[],
  football: readonly ExtractVenue[],
  opts: { joinDistanceM: number; centreMarginM: number },
): { venues: ExtractVenue[]; stats: CourtStats } {
  const ordered = [...features].sort((a, b) => compareRefs(a.ref, b.ref))
  const courts = ordered.filter((f) => f.role === 'court')
  const centres = ordered.filter((f) => f.role === 'centre' && !isPrivate(f.tags))
  const areas = centres
    .filter((c) => c.geometry.areaM2 !== null)
    .sort((a, b) => boxAreaM2(a.geometry.bbox) - boxAreaM2(b.geometry.bbox))

  const inside = new Map<string, ExtractFeature[]>()
  const loose: ExtractFeature[] = []
  for (const c of courts) {
    const home = areas.find((a) => boxContains(a.geometry.bbox, c.geometry, opts.centreMarginM))
    if (home) inside.set(home.ref, [...(inside.get(home.ref) ?? []), c])
    else loose.push(c)
  }

  let unnamed = 0
  const taken = new Set(football.flatMap((v) => [v.ref, ...(v.centre ? [v.centre] : [])]))
  const venues = football.map((v): ExtractVenue => {
    const own = v.centre ? ordered.find((f) => f.ref === v.centre && f.role === 'centre') : null
    const sports = own
      ? sportsFrom(
          own.tags,
          (inside.get(own.ref) ?? []).map((c) => c.tags),
        )
      : []
    return sports.length ? { ...v, sports } : v
  })
  const add = (centre: ExtractFeature | null, own: ExtractFeature[]) => {
    const parts = centre ? [centre, ...own] : own
    const sports = sportsFrom(
      centre?.tags ?? null,
      own.map((c) => c.tags),
    )
    const name = parts.map((p) => namesOf(p.tags)[0]).find(Boolean) ?? null
    if (sports.length === 0) return
    if (!name) {
      unnamed += own.length
      return
    }
    const geometry = centre?.geometry ?? combine(own.map((c) => c.geometry)) ?? own[0]!.geometry
    venues.push({
      ref: parts[0]!.ref,
      name,
      centre: centre?.ref ?? null,
      members: [],
      pitchTypes: [],
      geometry,
      tags: Object.assign({}, ...[...parts].reverse().map((p) => p.tags)) as OsmTags,
      timestamp:
        parts
          .map((p) => p.timestamp)
          .filter((t): t is string => t !== null)
          .sort()
          .at(-1) ?? null,
      disused: parts.every((p) => isDisused(p.tags)),
      football: false,
      sports,
    })
  }
  for (const c of centres) if (!taken.has(c.ref)) add(c, inside.get(c.ref) ?? [])

  // Loose courts under one name, next to each other, are one venue.
  const groups: { key: string; parts: ExtractFeature[] }[] = []
  for (const c of loose) {
    const name = namesOf(c.tags)[0]
    if (!name) {
      unnamed++
      continue
    }
    const key = fold(name)
    const near = groups.find(
      (g) =>
        g.key === key &&
        g.parts.some((p) => boxDistanceM(p.geometry.bbox, c.geometry.bbox) <= opts.joinDistanceM),
    )
    if (near) near.parts.push(c)
    else groups.push({ key, parts: [c] })
  }
  for (const g of groups) add(null, g.parts)
  venues.sort((a, b) => compareRefs(a.ref, b.ref))
  return {
    venues,
    stats: {
      courts: courts.length,
      courtVenues: venues.filter((v) => v.football === false).length,
      unnamedCourts: unnamed,
    },
  }
}
