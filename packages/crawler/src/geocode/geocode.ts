import vocab from '../../config/geocode.vi.json'
import { addressKey, provinceIndex, type ProvinceIndex } from '../normalize/address'
import { haversineKm } from '../vietnam'
import {
  geocodeCacheKey,
  type CachedGeocode,
  type GeocodeCache,
  type Geocoder,
  type GeocodeHit,
} from './geocoder'
import { isCommonRoad, matchRoad } from './road'
import {
  defaultGazetteer,
  judgePlaces,
  noOutlines,
  placeTarget,
  type Gazetteer,
  type PlaceLocator,
  type PlaceVerdict,
} from './place'
import { splitStreet } from './street'
import { sameVenueName } from './venue-name'
import {
  formerGeocodeQueries,
  geocodeQueries,
  type GeocodeAddress,
  type GeocodeLevel,
  type GeocodeQuery,
} from './normalize'

/*
 * Runs the query ladder for one address and judges the hits (ADR 0037, 0098). A house or street
 * hit counts only on the road the address names and inside a present ward that took over the
 * land of its former one; a hit by the venue's name must be a sports place of that name and lie
 * there too. Anything else is rejected and the ladder goes on: no pin is better than a wrong one.
 * Ward-level and coarser pins are stored with their radius and never count as an exact location.
 */

/**
 * Raise it when hits are judged differently: the worker then judges every stored result again
 * from the cached answers, without asking the geocoder.
 */
export const GEOCODE_JUDGE_VERSION = 2
/** Raise it when other queries are asked: venues without a pin are then asked about again. */
export const GEOCODE_QUERY_VERSION = 2

/** Admin objects by their address type; in Vietnam place_rank does not follow the 2025 levels. */
const WARD_TYPES = new Set([
  'suburb',
  'quarter',
  'village',
  'town',
  'city_district',
  'municipality',
  'hamlet',
  'neighbourhood',
  'borough',
])
const PROVINCE_TYPES = new Set(['city', 'state', 'province', 'region', 'country'])

/**
 * The address level a hit stands for. Since the 2025 reform OSM maps wards and communes as
 * administrative boundaries ranked 12 (where districts used to be) and the former districts as
 * historic boundaries, so boundaries and places go by their type; the rest by place_rank.
 */
export function levelOfHit(
  hit: Pick<GeocodeHit, 'placeRank' | 'category' | 'type' | 'addressType'>,
): GeocodeLevel {
  if (hit.category === 'boundary' && hit.type === 'historic') return 'district'
  if (hit.category === 'boundary' || hit.category === 'place') {
    const t = hit.addressType ?? hit.type
    if (WARD_TYPES.has(t)) return 'ward'
    if (PROVINCE_TYPES.has(t)) return 'province'
    if (t === 'county' || t === 'district') return 'district'
  }
  return levelOfRank(hit.placeRank)
}

export function levelOfRank(placeRank: number): GeocodeLevel {
  if (placeRank >= 28) return 'house'
  if (placeRank >= 26) return 'street'
  if (placeRank >= 16) return 'ward'
  if (placeRank >= 12) return 'district'
  return 'province'
}

/** Hits for one name or one house this close together are the same place. */
const SAME_PLACE_KM = 0.3

const LEVELS: GeocodeLevel[] = ['house', 'street', 'ward', 'district', 'province']
export const coarser = (a: GeocodeLevel, b: GeocodeLevel): GeocodeLevel =>
  LEVELS[Math.max(LEVELS.indexOf(a), LEVELS.indexOf(b))]!

/**
 * Accuracy radius bounds (m) per level: a bbox can be a point (house) or a whole province. A
 * street answer is one piece of the road, so its box says little: four of five venues lie within
 * 1,300 m of it, half within 450 m (ADR 0098). It is never an exact location.
 */
export const ACCURACY_BOUNDS_M: Record<GeocodeLevel, [number, number]> = {
  house: [10, 100],
  street: [1_500, 5_000],
  ward: [500, 5_000],
  district: [2_000, 20_000],
  province: [10_000, 150_000],
}

/** Confidence before agreement factors. */
export const BASE_CONFIDENCE: Record<GeocodeLevel, number> = {
  house: 0.9,
  street: 0.65,
  ward: 0.35,
  district: 0.15,
  province: 0.05,
}

/** An alley's radius: nine of ten venues lie within 300 m of its middle. */
const ALLEY_ACCURACY_M = [150, 300] as const

export function accuracyOf(
  hit: GeocodeHit,
  level: GeocodeLevel,
  atLeast: number = ACCURACY_BOUNDS_M[level][0],
): number {
  const hi = ACCURACY_BOUNDS_M[level][1]
  const lo = atLeast
  const half = hit.bbox
    ? (haversineKm(hit.bbox.south, hit.bbox.west, hit.bbox.north, hit.bbox.east) * 1000) / 2
    : lo
  return Math.round(Math.min(hi, Math.max(lo, half)))
}

const POI_LEISURE = new Set(vocab.poi.leisure)
const POI_SPORT = new Set(vocab.poi.sport)

/** A leisure place of a sports kind, or anything tagged with a football sport. */
export const isSportsPlace = (hit: GeocodeHit) =>
  (hit.category === 'leisure' && POI_LEISURE.has(hit.type)) ||
  (hit.category === 'sport' && POI_SPORT.has(hit.type))

export type JudgedHit = {
  hit: GeocodeHit
  level: GeocodeLevel
  accuracyM: number
  confidence: number
  /** Why the confidence went down (or the hit was rejected). */
  notes: string[]
  rejected: boolean
}

/** Judges one hit against the address, the query that produced it and the place it lies in. */
export function judgeHit(
  hit: GeocodeHit,
  a: GeocodeAddress,
  query: GeocodeQuery,
  place: PlaceVerdict,
  venueName: string | null = null,
  index: ProvinceIndex = defaultIndex(),
): JudgedHit {
  const notes: string[] = []
  let rejected = false
  const reject = (note: string) => {
    notes.push(note)
    rejected = true
  }
  if (query.kind === 'poi') {
    if (!isSportsPlace(hit)) reject('not_a_sports_place')
    else if (!hit.name || !venueName || !sameVenueName(venueName, hit.name)) reject('other_name')
  }
  // A rung never gives a finer level than it asked for: a district query that lands on a
  // ward-ranked object still only proves the district. A name alone is no proof of the place
  // (many venues carry their ward's name): it is exact only on the road of the address.
  let alley = false
  let level =
    query.kind === 'poi'
      ? a.road &&
        hit.address.road &&
        matchRoad({ ...a, road: a.road }, hit.address.road) !== 'other'
        ? 'house'
        : 'street'
      : coarser(levelOfHit(hit), query.level)

  if (query.kind === 'address' && (level === 'house' || level === 'street')) {
    const road = hit.address.road ?? (hit.category === 'highway' ? hit.name : null)
    const match = a.road && road ? matchRoad({ ...a, road: a.road }, road) : 'other'
    if (match === 'other') reject('road_differs')
    else if (isCommonRoad(a.road!)) reject('road_too_common')
    else if (match === 'alley') {
      // The alley the address names, or the one at the house: short enough to be the place.
      alley = !a.deep && query.level === 'house'
      level = alley ? 'house' : 'street'
    } else if (level === 'house') {
      // Something else on the road (a shop, another number) says nothing about this house.
      const number = splitStreet(hit.address.house_number ?? '').houseNumber
      if (number !== a.houseNumber) reject('house_differs')
      // The house at the mouth of the alley is not the venue in it.
      else if (a.alley) level = 'street'
    }
  }

  let confidence = BASE_CONFIDENCE[level]
  // Province: the hit must sit in the province the address names.
  let hitProvince: string | null = null
  for (const k of vocab.hitProvinceKeys) {
    const v = hit.address[k]
    const id = v ? index.names.get(addressKey(v))?.id : undefined
    if (id) {
      hitProvince = id
      break
    }
  }
  if (a.provinceId && hitProvince && hitProvince !== a.provinceId) reject('other_province')
  else if (!hitProvince) {
    notes.push('province_unknown')
    confidence *= 0.7
  }

  // The place: a precise hit needs proof, a ward only must not contradict.
  const precise = level === 'house' || level === 'street'
  if (precise || level === 'ward') {
    if (place.ok) {
      if (place.by === 'outline') confidence = Math.min(1, confidence * 1.1)
      else notes.push('place_by_name')
    } else if (place.by !== 'none') reject('other_place')
    else if (precise) reject('place_unknown')
    else {
      notes.push('place_unknown')
      confidence *= 0.6
    }
  }

  return {
    hit,
    level,
    accuracyM: alley
      ? Math.min(ALLEY_ACCURACY_M[1], Math.max(ALLEY_ACCURACY_M[0], accuracyOf(hit, 'street', 0)))
      : accuracyOf(hit, level),
    confidence: Math.round(confidence * 1000) / 1000,
    notes,
    rejected,
  }
}

let sharedIndex: ProvinceIndex | null = null
const defaultIndex = () => (sharedIndex ??= provinceIndex())

export type GeocodeOutcome =
  | {
      status: 'geocoded'
      lat: number
      lng: number
      level: GeocodeLevel
      accuracyM: number
      confidence: number
      query: string
      cacheKey: string
      provider: string
      attribution: string
      /** When the provider answered (the cache entry's time). */
      fetchedAt: string
      osm: string | null
      /** What proved the place: an outline, or (where OSM has none) the ward in the answer. */
      placeBy: PlaceVerdict['by']
      /** Every finer query has an answer; otherwise asking on may still find a better pin. */
      complete: boolean
      /** Requests sent to the geocoder (cache hits are free). */
      requests: number
      tried: number
      /** Why hits were rejected on the way, each with its count. */
      rejected: Record<string, number>
    }
  | {
      status: 'no_match'
      requests: number
      tried: number
      /** `not_asked`: a query of the ladder has no answer yet (budget, or cache only). */
      reason: 'no_query' | 'no_hit' | 'not_asked'
      rejected: Record<string, number>
    }

export type GeocodeOptions = {
  /** Null judges from the cache alone: nothing is sent. */
  geocoder: Geocoder | null
  cache: GeocodeCache
  /** The provider whose cached answers are read without a geocoder. */
  provider?: string
  /** Outlines of the present wards; without them the names in the answer decide. */
  locator?: PlaceLocator
  gazetteer?: Gazetteer
  /** Also read the answers to the first version's queries (never asks them). */
  formerQueries?: boolean
  /** Stop after this many geocoder requests for one address (default 4). */
  maxRequests?: number
  /** Ignore hits below this confidence (default 0.05). */
  minConfidence?: number
  index?: ProvinceIndex
  now?: () => Date
}

/**
 * Geocodes one normalized address: walks the ladder, answering from the cache when it can, and
 * returns the first house or venue it accepts (the most confident of its rung). A coarser hit is
 * kept and returned only when no later rung gives an exact one. Geocoder errors
 * propagate (the job retries later); a rung that finds nothing is cached as not_found.
 */
export async function geocodeAddress(
  a: GeocodeAddress,
  venueName: string | null,
  opts: GeocodeOptions,
): Promise<GeocodeOutcome> {
  const g = opts.gazetteer ?? defaultGazetteer()
  const ladder = geocodeQueries(a, venueName, g).map((query) => ({ query, ask: true }))
  const queries = opts.formerQueries
    ? [
        ...ladder,
        ...formerGeocodeQueries(a, venueName)
          .filter((f) => !ladder.some((l) => l.query.q === f.q))
          .map((query) => ({ query, ask: false })),
      ].sort((x, y) => LEVELS.indexOf(x.query.level) - LEVELS.indexOf(y.query.level))
    : ladder
  const rejected: Record<string, number> = {}
  if (queries.length === 0)
    return { status: 'no_match', requests: 0, tried: 0, reason: 'no_query', rejected }
  const provider = opts.geocoder?.provider ?? opts.provider ?? 'nominatim'
  const target = placeTarget(a, g)
  const locator = opts.locator ?? noOutlines
  const maxRequests = opts.maxRequests ?? 4
  const minConfidence = opts.minConfidence ?? 0.05
  const now = opts.now ?? (() => new Date())
  let requests = 0
  let tried = 0
  let notAsked = false
  type Geocoded = Extract<GeocodeOutcome, { status: 'geocoded' }>
  let coarse: Geocoded | null = null
  for (const { query, ask } of queries) {
    // A coarse pin in hand: only a finer one is worth asking for.
    if (coarse && query.level !== 'house') continue
    const key = geocodeCacheKey(provider, query.q)
    let entry: CachedGeocode | null = await opts.cache.get(key)
    if (!entry) {
      if (!ask) continue
      if (!opts.geocoder) {
        notAsked = true
        continue
      }
      if (requests >= maxRequests) {
        notAsked = true
        break
      }
      requests++
      const hits = await opts.geocoder.search({ q: query.q, limit: 5 })
      entry = {
        key,
        provider,
        query: query.q,
        status: hits.length ? 'found' : 'not_found',
        hits,
        attribution: opts.geocoder.attribution,
        fetchedAt: now().toISOString(),
      }
      await opts.cache.put(entry)
    }
    tried++
    const places = await judgePlaces(entry.hits, target, locator, g)
    const judged = entry.hits.map((h, i) => ({
      ...judgeHit(h, a, query, places[i]!, venueName, opts.index),
      placeBy: places[i]!.by,
    }))
    for (const j of judged) {
      const why = j.rejected ? j.notes.find((n) => n !== 'province_unknown') : undefined
      if (why) rejected[why] = (rejected[why] ?? 0) + 1
    }
    const accepted = judged
      .filter((j) => !j.rejected && j.confidence >= minConfidence)
      .sort((x, y) => y.confidence - x.confidence)
    const first = accepted[0]
    if (!first) continue
    const same = accepted.filter((j) => j.level === first.level)
    // A name or a house that fits several places apart places none of them; the same place mapped
    // twice (node and area) is one.
    const apart = same.some(
      (j) => haversineKm(first.hit.lat, first.hit.lng, j.hit.lat, j.hit.lng) > SAME_PLACE_KM,
    )
    if (apart && first.level === 'house') {
      rejected.ambiguous = (rejected.ambiguous ?? 0) + 1
      continue
    }
    const found: Geocoded = {
      status: 'geocoded',
      lat: first.hit.lat,
      lng: first.hit.lng,
      level: first.level,
      accuracyM: first.accuracyM,
      confidence: first.confidence,
      query: query.q,
      cacheKey: key,
      provider: entry.provider,
      attribution: entry.attribution,
      fetchedAt: entry.fetchedAt,
      osm: first.hit.osm,
      placeBy: first.placeBy,
      complete: true,
      requests,
      tried,
      rejected,
    }
    if (first.level === 'house') return found
    coarse ??= found
  }
  if (coarse) return { ...coarse, requests, tried, complete: !notAsked }
  return {
    status: 'no_match',
    requests,
    tried,
    reason: notAsked ? 'not_asked' : 'no_hit',
    rejected,
  }
}
