import { createHash } from 'node:crypto'
import { z } from 'zod'
import { CrawlError } from '../errors'
import type { Http } from '../http'

/*
 * Geocoders behind one interface (ADR 0037). Nominatim is the only adapter today; a
 * self-hosted Nominatim is the same adapter with another base URL, and Photon (same OSM data,
 * GeoJSON answers) would be a second adapter returning the same hits.
 *
 * Public Nominatim usage policy (https://operations.osmfoundation.org/policies/nominatim/):
 * at most 1 request per second, and 4 per minute for scripts that run at regular intervals,
 * a User-Agent that identifies the application, every result cached, no systematic or grid
 * queries, results attributed to OpenStreetMap (ODbL). The worker enforces the spacing
 * through the shared host limiter; this module never retries on its own.
 */

export const GeocodeHit = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** OSM object, e.g. "way/123". */
  osm: z.string().nullable(),
  /** Nominatim place_rank: 30 house or POI, 26-27 street, 16-25 ward, 12-15 district, 8 province. */
  placeRank: z.number().int().min(0).max(30),
  category: z.string(),
  type: z.string(),
  addressType: z.string().nullable(),
  name: z.string().nullable(),
  displayName: z.string(),
  address: z.record(z.string(), z.string()),
  bbox: z
    .object({ south: z.number(), north: z.number(), west: z.number(), east: z.number() })
    .nullable(),
})
export type GeocodeHit = z.infer<typeof GeocodeHit>

export type GeocodeRequest = { q: string; limit?: number }

export interface Geocoder {
  /** Stable provider id, part of the cache key ("nominatim"). */
  readonly provider: string
  /** Attribution to store and show with results. */
  readonly attribution: string
  search(req: GeocodeRequest): Promise<GeocodeHit[]>
}

export const NOMINATIM_PUBLIC_URL = 'https://nominatim.openstreetmap.org'
export const OSM_ATTRIBUTION =
  'Data (c) OpenStreetMap contributors, ODbL 1.0. https://osm.org/copyright'
/** Spacing for the public instance from a scheduled job: 4 requests per minute (policy). */
export const NOMINATIM_PUBLIC_INTERVAL_MS = 15_000
/** The policy's absolute floor, for any use of the public instance. */
export const NOMINATIM_PUBLIC_MIN_INTERVAL_MS = 1_000

export const isPublicNominatim = (baseUrl: string) =>
  new URL(baseUrl).hostname === new URL(NOMINATIM_PUBLIC_URL).hostname

/** Spacing for a Nominatim host: never below the policy floor on the public instance. */
export function nominatimIntervalMs(baseUrl: string, requestedMs?: number): number {
  if (!isPublicNominatim(baseUrl)) return Math.max(0, requestedMs ?? 1_000)
  return Math.max(NOMINATIM_PUBLIC_MIN_INTERVAL_MS, requestedMs ?? NOMINATIM_PUBLIC_INTERVAL_MS)
}

const num = z.union([
  z.number(),
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
])
const NominatimPlace = z.object({
  osm_type: z.string().optional(),
  osm_id: z.union([z.number(), z.string()]).optional(),
  lat: num,
  lon: num,
  category: z.string().optional(),
  class: z.string().optional(),
  type: z.string().default(''),
  place_rank: z.number().int().min(0).max(30).optional(),
  addresstype: z.string().optional(),
  name: z.string().nullish(),
  display_name: z.string().default(''),
  address: z.record(z.string(), z.unknown()).optional(),
  boundingbox: z.tuple([num, num, num, num]).optional(),
})

/** Maps one Nominatim jsonv2 place to a hit; null when it does not parse. */
export function nominatimHit(raw: unknown): GeocodeHit | null {
  const r = NominatimPlace.safeParse(raw)
  if (!r.success) return null
  const p = r.data
  const address: Record<string, string> = {}
  for (const [k, v] of Object.entries(p.address ?? {})) if (typeof v === 'string') address[k] = v
  const hit = {
    lat: p.lat,
    lng: p.lon,
    osm: p.osm_type && p.osm_id !== undefined ? `${p.osm_type}/${p.osm_id}` : null,
    placeRank: p.place_rank ?? 30,
    category: p.category ?? p.class ?? '',
    type: p.type,
    addressType: p.addresstype ?? null,
    name: p.name || null,
    displayName: p.display_name,
    address,
    bbox: p.boundingbox
      ? {
          south: p.boundingbox[0],
          north: p.boundingbox[1],
          west: p.boundingbox[2],
          east: p.boundingbox[3],
        }
      : null,
  }
  return GeocodeHit.safeParse(hit).success ? hit : null
}

export type NominatimOptions = {
  http: Http
  /** NOMINATIM_URL; the public instance by default. */
  baseUrl?: string
  /** Sent as `email` (the policy's contact for heavy users); never logged. */
  email?: string | null
  /** Answer language (names as people write them locally). */
  language?: string
}

/** Nominatim `/search` (jsonv2, address details, Vietnam only). */
export function nominatimGeocoder(opts: NominatimOptions): Geocoder {
  const base = (opts.baseUrl ?? NOMINATIM_PUBLIC_URL).replace(/\/+$/, '')
  return {
    provider: 'nominatim',
    attribution: OSM_ATTRIBUTION,
    async search(req) {
      const u = new URL(`${base}/search`)
      u.searchParams.set('q', req.q)
      u.searchParams.set('format', 'jsonv2')
      u.searchParams.set('addressdetails', '1')
      u.searchParams.set('countrycodes', 'vn')
      u.searchParams.set('limit', String(req.limit ?? 5))
      u.searchParams.set('accept-language', opts.language ?? 'vi')
      if (opts.email) u.searchParams.set('email', opts.email)
      const res = await opts.http(u.toString(), {
        headers: { accept: 'application/json' },
        countsAsPage: false,
      })
      let body: unknown
      try {
        body = JSON.parse(res.text())
      } catch {
        throw new CrawlError('geocoder_bad_response', true)
      }
      if (!Array.isArray(body)) throw new CrawlError('geocoder_bad_response', true)
      return body.map(nominatimHit).filter((h): h is GeocodeHit => h !== null)
    },
  }
}

/** Cache key of one query to one provider: sha256 hex. */
export function geocodeCacheKey(provider: string, q: string): string {
  return createHash('sha256')
    .update(`${provider}\n${q.normalize('NFC').trim()}`)
    .digest('hex')
}

export type CachedGeocode = {
  key: string
  provider: string
  query: string
  status: 'found' | 'not_found'
  hits: GeocodeHit[]
  attribution: string
  fetchedAt: string
}

/** Permanent result cache (policy: cache every result). */
export interface GeocodeCache {
  get(key: string): Promise<CachedGeocode | null>
  put(entry: CachedGeocode): Promise<void>
}

export function memoryGeocodeCache(): GeocodeCache & { entries: Map<string, CachedGeocode> } {
  const entries = new Map<string, CachedGeocode>()
  return {
    entries,
    async get(key) {
      return entries.get(key) ?? null
    },
    async put(e) {
      if (!entries.has(e.key)) entries.set(e.key, e)
    },
  }
}

/** A geocoder answering from a fixed table of query -> hits (tests, dry runs). */
export function fakeGeocoder(
  table: Record<string, GeocodeHit[]>,
  provider = 'fake',
): Geocoder & { calls: string[] } {
  const calls: string[] = []
  return {
    provider,
    attribution: 'fixture',
    calls,
    async search(req) {
      calls.push(req.q)
      return table[req.q] ?? []
    },
  }
}
