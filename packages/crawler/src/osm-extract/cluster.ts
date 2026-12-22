import type { PitchType } from '@scm/contract'
import { fold } from '../text'
import type { VenueAnchors } from './anchors'
import type { OsmSport } from './courts'
import {
  boxAreaM2,
  boxContains,
  boxDistanceM,
  combine,
  M_PER_DEG_LAT,
  type Geometry,
} from './geometry'
import { compareRefs, type ExtractFeature } from './parse'
import { isDisused, namesOf, sportsOf, type OsmTags } from './tags'

/*
 * Pitches to venues (pure). Mappers draw every pitch of a five-pitch venue as its own way, so
 * one venue is:
 *
 *   1. a sports centre (way or relation) with the football pitches inside its box, when its
 *      sport or name says football or at least one football pitch lies inside it;
 *   2. otherwise, pitches (and point-mapped sports centres) within `joinDistanceM` of each
 *      other that carry the same name (folded), plus unnamed pitches next to them. Two
 *      differently named groups never merge: neighbouring venues stay apart;
 *   3. unnamed pitches next to each other only, which make an unnamed venue (dropped later:
 *      a candidate needs a name).
 *
 * The venue's ref is the centre's, else the lowest ref among its named members, so it stays
 * the same from one extract to the next while pitches are added or redrawn.
 *
 * The result does not depend on the order of the input: features are put in canonical order
 * (ref, then role) first, and every tie (two equally small centres around a pitch, an unnamed
 * pitch equally close to two named groups) goes to the lowest ref.
 */

export type ClusterOptions = {
  /** Gap between two pitches' boxes up to which they are one venue. */
  joinDistanceM: number
  /** Slack around a centre's box when testing whether a pitch lies inside. */
  centreMarginM: number
}

export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = { joinDistanceM: 30, centreMarginM: 10 }

export type ExtractVenue = {
  ref: string
  name: string | null
  /** The sports centre the venue is, if any. */
  centre: string | null
  /** Football pitches of the venue (refs). */
  members: string[]
  pitchTypes: PitchType[]
  geometry: Geometry
  /** The centre's tags, gaps filled from the named pitches, then the others. */
  tags: OsmTags
  /** Latest edit among the centre and its pitches. */
  timestamp: string | null
  /** Every part is mapped as disused. */
  disused: boolean
  /**
   * Unnamed venues only (ADR 0040): the nearest named road, landmark and locality, from
   * which the venue's generated label is made. Set by the extract provider after clustering.
   */
  anchors?: VenueAnchors | null
  /** False: a venue of other sports only (courts.ts); absent for football venues. */
  football?: false
  /** The other sports played there. */
  sports?: OsmSport[]
}

export type ClusterStats = {
  pitches: number
  centres: number
  /** Centres that are football venues (by tags or by a pitch inside). */
  footballCentres: number
  pitchesInCentres: number
  venues: number
  unnamedVenues: number
}

/** 5, 7 or 11-a-side from a pitch's tags, else its mapped area (m2); null when unknown. */
export function pitchTypeOf(f: Pick<ExtractFeature, 'tags' | 'geometry'>): PitchType | null {
  if (sportsOf(f.tags).includes('futsal')) return '5'
  const a = f.geometry.areaM2
  if (a === null || a < 200) return null
  if (a <= 1500) return '5'
  if (a <= 4000) return '7'
  if (a <= 15000) return '11'
  return null // a whole sports ground drawn as one pitch
}

const nameKey = (f: ExtractFeature) => {
  const n = namesOf(f.tags)[0]
  return n ? fold(n) : null
}

const ROLE_ORDER: Record<ExtractFeature['role'], number> = { centre: 0, pitch: 1, court: 2 }

/** Canonical feature order: ref, then role (one OSM object may be read in both roles). */
export function compareFeatures(a: ExtractFeature, b: ExtractFeature): number {
  const c = compareRefs(a.ref, b.ref) || ROLE_ORDER[a.role] - ROLE_ORDER[b.role]
  if (c !== 0) return c
  // Two different objects under one ref and role should not occur; if they do, their content
  // decides, never their position in the input.
  const x = JSON.stringify(a)
  const y = JSON.stringify(b)
  return x < y ? -1 : x > y ? 1 : 0
}

/** Union-find over indices. */
function unionFind(n: number) {
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!
      i = parent[i]!
    }
    return i
  }
  return {
    find,
    union(a: number, b: number) {
      const ra = find(a)
      const rb = find(b)
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb)
    },
  }
}

/** Grid buckets so neighbour searches look at a few cells, not every pitch. */
function spatialIndex(items: ExtractFeature[], cellM: number) {
  const cellDeg = cellM / M_PER_DEG_LAT
  const cells = new Map<string, number[]>()
  const key = (x: number, y: number) => `${x}:${y}`
  items.forEach((f, i) => {
    const b = f.geometry.bbox
    for (let y = Math.floor(b.south / cellDeg); y <= Math.floor(b.north / cellDeg); y++) {
      for (let x = Math.floor(b.west / cellDeg); x <= Math.floor(b.east / cellDeg); x++) {
        const k = key(x, y)
        const list = cells.get(k)
        if (list) list.push(i)
        else cells.set(k, [i])
      }
    }
  })
  return (i: number): number[] => {
    const b = items[i]!.geometry.bbox
    const out = new Set<number>()
    for (let y = Math.floor(b.south / cellDeg) - 1; y <= Math.floor(b.north / cellDeg) + 1; y++) {
      for (let x = Math.floor(b.west / cellDeg) - 1; x <= Math.floor(b.east / cellDeg) + 1; x++) {
        for (const j of cells.get(key(x, y)) ?? []) if (j !== i) out.add(j)
      }
    }
    return [...out].sort((a, c) => a - c)
  }
}

function mergeTags(parts: ExtractFeature[]): OsmTags {
  const out: OsmTags = {}
  for (const p of parts) for (const [k, v] of Object.entries(p.tags)) if (!(k in out)) out[k] = v
  return out
}

const latest = (parts: ExtractFeature[]) =>
  parts
    .map((p) => p.timestamp)
    .filter((t): t is string => t !== null)
    .sort()
    .at(-1) ?? null

/** The most frequent name among the parts (ties: the part with the lowest ref). */
function venueName(parts: ExtractFeature[]): string | null {
  const counts = new Map<string, { name: string; n: number }>()
  for (const p of parts) {
    const n = namesOf(p.tags)[0]
    if (!n) continue
    const k = fold(n)
    const c = counts.get(k)
    if (c) c.n++
    else counts.set(k, { name: n, n: 1 })
  }
  let best: { name: string; n: number } | null = null
  for (const c of counts.values()) if (!best || c.n > best.n) best = c
  return best?.name ?? null
}

function toVenue(centre: ExtractFeature | null, pitches: ExtractFeature[]): ExtractVenue {
  const sorted = [...pitches].sort((a, b) => compareRefs(a.ref, b.ref))
  const named = sorted.filter((p) => namesOf(p.tags).length > 0)
  const ordered = [
    ...(centre ? [centre] : []),
    ...named,
    ...sorted.filter((p) => !named.includes(p)),
  ]
  // The operator names the venue when nobody named it (as the Overpass mapper does).
  const name =
    (centre && namesOf(centre.tags)[0]) ||
    venueName(sorted) ||
    ordered.map((p) => p.tags.operator?.trim()).find(Boolean) ||
    null
  const pitchTypes = [
    ...new Set(sorted.map(pitchTypeOf).filter((t): t is PitchType => t !== null)),
  ].sort((a, b) => Number(a) - Number(b))
  const geometry =
    centre && centre.geometry.areaM2 !== null
      ? centre.geometry
      : (combine(sorted.map((p) => p.geometry)) ?? centre!.geometry)
  const parts = centre ? [centre, ...sorted] : sorted
  return {
    ref: centre?.ref ?? (named[0] ?? sorted[0]!).ref,
    name,
    centre: centre?.ref ?? null,
    members: sorted.map((p) => p.ref),
    pitchTypes,
    geometry,
    tags: mergeTags(ordered),
    timestamp: latest(parts),
    disused: parts.every((p) => isDisused(p.tags)),
  }
}

export function clusterVenues(
  features: readonly ExtractFeature[],
  opts: ClusterOptions = DEFAULT_CLUSTER_OPTIONS,
): { venues: ExtractVenue[]; stats: ClusterStats } {
  // Indices below follow this order, so "first" always means "lowest ref".
  const ordered = [...features].sort(compareFeatures)
  const pitches = ordered.filter((f) => f.role === 'pitch')
  const centres = ordered.filter((f) => f.role === 'centre')
  const areaCentres = centres.filter((c) => c.geometry.areaM2 !== null)
  const pointCentres = centres.filter((c) => c.geometry.areaM2 === null)

  // 1. Pitches inside an area-mapped centre belong to the smallest such centre.
  const inside = new Map<string, ExtractFeature[]>()
  const loose: ExtractFeature[] = []
  for (const p of pitches) {
    let best: ExtractFeature | null = null
    for (const c of areaCentres) {
      if (c.ref === p.ref || !boxContains(c.geometry.bbox, p.geometry, opts.centreMarginM)) continue
      // Strictly smaller only: among equal boxes the lowest ref (seen first) keeps the pitch.
      if (!best || boxAreaM2(c.geometry.bbox) < boxAreaM2(best.geometry.bbox)) best = c
    }
    if (best) inside.set(best.ref, [...(inside.get(best.ref) ?? []), p])
    else loose.push(p)
  }
  const venues: ExtractVenue[] = []
  let footballCentres = 0
  for (const c of areaCentres) {
    const own = inside.get(c.ref) ?? []
    if (!c.football && own.length === 0) continue
    footballCentres++
    venues.push(toVenue(c, own))
  }

  // 2 and 3. Loose pitches and point-mapped centres, grouped by name and distance.
  const items = [...loose, ...pointCentres]
  const keys = items.map(nameKey)
  const near = spatialIndex(items, Math.max(opts.joinDistanceM, 20))
  const uf = unionFind(items.length)
  const close = (i: number, j: number) =>
    boxDistanceM(items[i]!.geometry.bbox, items[j]!.geometry.bbox) <= opts.joinDistanceM
  for (let i = 0; i < items.length; i++) {
    if (keys[i] === null) continue
    for (const j of near(i)) if (j > i && keys[j] === keys[i] && close(i, j)) uf.union(i, j)
  }
  const unnamed = items.map((_, i) => i).filter((i) => keys[i] === null)
  const attached = new Set<number>()
  for (const i of unnamed) {
    let best = -1
    let bestD = Infinity
    for (const j of near(i)) {
      if (keys[j] === null) continue
      const d = boxDistanceM(items[i]!.geometry.bbox, items[j]!.geometry.bbox)
      // Strictly closer only: `near` lists indices ascending, so a tie keeps the lowest ref.
      if (d <= opts.joinDistanceM && d < bestD) {
        best = j
        bestD = d
      }
    }
    if (best >= 0) {
      uf.union(i, best)
      attached.add(i)
    }
  }
  for (const i of unnamed) {
    if (attached.has(i)) continue
    for (const j of near(i)) if (keys[j] === null && !attached.has(j) && close(i, j)) uf.union(i, j)
  }
  const groups = new Map<number, number[]>()
  items.forEach((_, i) => {
    const r = uf.find(i)
    groups.set(r, [...(groups.get(r) ?? []), i])
  })
  for (const idx of groups.values()) {
    const parts = idx.map((i) => items[i]!)
    const groupPitches = parts.filter((p) => p.role === 'pitch')
    const groupCentres = parts
      .filter((p) => p.role === 'centre')
      .sort((a, b) => compareRefs(a.ref, b.ref))
    if (groupPitches.length === 0 && !groupCentres.some((c) => c.football)) continue
    const centre = groupCentres.find((c) => c.football) ?? groupCentres[0] ?? null
    venues.push(toVenue(centre, groupPitches))
  }
  venues.sort((a, b) => compareRefs(a.ref, b.ref))
  return {
    venues,
    stats: {
      pitches: pitches.length,
      centres: centres.length,
      footballCentres,
      pitchesInCentres: pitches.length - loose.length,
      venues: venues.length,
      // Sports centres without a name included.
      unnamedVenues: venues.filter((v) => v.name === null).length,
    },
  }
}
