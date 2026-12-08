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
import {
  geocodeQueries,
  type GeocodeAddress,
  type GeocodeLevel,
  type GeocodeQuery,
} from './normalize'

/*
 * Runs the query ladder for one address and judges the hits (ADR 0037). A hit is rejected
 * when it lies in another province than the address names, or when a venue-name query
 * returns something that is not a sports place. The level comes from Nominatim's place_rank;
 * the accuracy radius from the hit's bounding box, clamped per level; the confidence from the
 * level, times agreement of road and ward with the address. Ward-level and coarser pins are
 * stored with their radius and never count as an exact location.
 */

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

/** Hits of one name query this close together are the same place. */
const POI_SAME_PLACE_KM = 0.3

const LEVELS: GeocodeLevel[] = ['house', 'street', 'ward', 'district', 'province']
export const coarser = (a: GeocodeLevel, b: GeocodeLevel): GeocodeLevel =>
  LEVELS[Math.max(LEVELS.indexOf(a), LEVELS.indexOf(b))]!

/** Accuracy radius bounds (m) per level: a bbox can be a point (house) or a whole province. */
export const ACCURACY_BOUNDS_M: Record<GeocodeLevel, [number, number]> = {
  house: [10, 100],
  street: [50, 500],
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

export function accuracyOf(hit: GeocodeHit, level: GeocodeLevel): number {
  const [lo, hi] = ACCURACY_BOUNDS_M[level]
  const half = hit.bbox
    ? (haversineKm(hit.bbox.south, hit.bbox.west, hit.bbox.north, hit.bbox.east) * 1000) / 2
    : lo
  return Math.round(Math.min(hi, Math.max(lo, half)))
}

const WARD_PREFIX = new RegExp(
  `^(?:${vocab.wardMarkers
    .slice()
    .sort((a, b) => b.length - a.length)
    .join('|')})\\s+`,
)
const wardKey = (s: string) => addressKey(s).replace(WARD_PREFIX, '')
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

/** Judges one hit against the address and the query that produced it. */
export function judgeHit(
  hit: GeocodeHit,
  a: GeocodeAddress,
  query: GeocodeQuery,
  index: ProvinceIndex = defaultIndex(),
): JudgedHit {
  const notes: string[] = []
  let rejected = false
  if (query.kind === 'poi' && !isSportsPlace(hit)) {
    notes.push('not_a_sports_place')
    rejected = true
  }
  // A rung never gives a finer level than it asked for: a district query that lands on a
  // ward-ranked object still only proves the district.
  const level = query.kind === 'poi' ? 'house' : coarser(levelOfHit(hit), query.level)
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
  if (a.provinceId && hitProvince && hitProvince !== a.provinceId) {
    notes.push('other_province')
    rejected = true
  } else if (!hitProvince) {
    notes.push('province_unknown')
    confidence *= 0.7
  }

  // Ward: named wards only (numbered wards were abolished in 2025 and OSM no longer has them).
  if (a.ward && !a.wardNumbered && (level === 'house' || level === 'street' || level === 'ward')) {
    const want = wardKey(a.ward)
    const got = vocab.hitWardKeys.map((k) => hit.address[k]).filter((v): v is string => !!v)
    // The display name lists the whole hierarchy; OSM address tags on a POI can lag behind it.
    const all = [...got, ...hit.displayName.split(',')]
    if (all.some((v) => wardKey(v) === want)) confidence = Math.min(1, confidence * 1.1)
    else if (got.length > 0) {
      notes.push('ward_differs')
      confidence *= 0.6
    }
  }

  // Road: a house or street hit on another road is a guess.
  if (query.kind === 'address' && a.road && (level === 'house' || level === 'street')) {
    const road = hit.address.road ? addressKey(hit.address.road) : null
    const want = addressKey(a.road)
    if (!road || !(road.includes(want) || want.includes(road))) {
      notes.push('road_differs')
      confidence *= 0.5
    }
  }

  return {
    hit,
    level,
    accuracyM: accuracyOf(hit, level),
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
      /** Requests sent to the geocoder (cache hits are free). */
      requests: number
      tried: number
    }
  | { status: 'no_match'; requests: number; tried: number; reason: 'no_query' | 'no_hit' }

export type GeocodeOptions = {
  geocoder: Geocoder
  cache: GeocodeCache
  /** Stop after this many geocoder requests for one address (default 4). */
  maxRequests?: number
  /** Ignore hits below this confidence (default 0.05). */
  minConfidence?: number
  index?: ProvinceIndex
  now?: () => Date
}

/**
 * Geocodes one normalized address: walks the ladder, answering from the cache when it can,
 * and returns the first accepted hit (the most confident of its rung). Geocoder errors
 * propagate (the job retries later); a rung that finds nothing is cached as not_found.
 */
export async function geocodeAddress(
  a: GeocodeAddress,
  venueName: string | null,
  opts: GeocodeOptions,
): Promise<GeocodeOutcome> {
  const queries = geocodeQueries(a, venueName)
  if (queries.length === 0) return { status: 'no_match', requests: 0, tried: 0, reason: 'no_query' }
  const maxRequests = opts.maxRequests ?? 4
  const minConfidence = opts.minConfidence ?? 0.05
  const now = opts.now ?? (() => new Date())
  let requests = 0
  let tried = 0
  for (const query of queries) {
    const key = geocodeCacheKey(opts.geocoder.provider, query.q)
    let entry: CachedGeocode | null = await opts.cache.get(key)
    if (!entry) {
      if (requests >= maxRequests) break
      requests++
      const hits = await opts.geocoder.search({ q: query.q, limit: 5 })
      entry = {
        key,
        provider: opts.geocoder.provider,
        query: query.q,
        status: hits.length ? 'found' : 'not_found',
        hits,
        attribution: opts.geocoder.attribution,
        fetchedAt: now().toISOString(),
      }
      await opts.cache.put(entry)
    }
    tried++
    const accepted = entry.hits
      .map((h) => judgeHit(h, a, query, opts.index))
      .filter((j) => !j.rejected && j.confidence >= minConfidence)
      .sort((x, y) => y.confidence - x.confidence)
    // A name that fits several sports places apart (a generic name) places none of them; the
    // same place mapped twice (node and area) is one.
    const first = accepted[0]
    const spread =
      first && query.kind === 'poi'
        ? accepted.some(
            (j) =>
              haversineKm(first.hit.lat, first.hit.lng, j.hit.lat, j.hit.lng) > POI_SAME_PLACE_KM,
          )
        : false
    const best = spread ? undefined : first
    if (best) {
      return {
        status: 'geocoded',
        lat: best.hit.lat,
        lng: best.hit.lng,
        level: best.level,
        accuracyM: best.accuracyM,
        confidence: best.confidence,
        query: query.q,
        cacheKey: key,
        provider: entry.provider,
        attribution: entry.attribution,
        fetchedAt: entry.fetchedAt,
        osm: best.hit.osm,
        requests,
        tried,
      }
    }
  }
  return { status: 'no_match', requests, tried, reason: 'no_hit' }
}
