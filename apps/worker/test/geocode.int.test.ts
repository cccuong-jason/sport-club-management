import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ingestCandidate, type Database } from '@scm/core'
import type { ObservationInput, VenueCandidate } from '@scm/contract'
import {
  CrawlError,
  fakeGeocoder,
  geocodeQueries,
  memoryHostLimiter,
  normalizeAddress,
  type FetchLike,
  type GeocodeHit,
  type Geocoder,
} from '@scm/crawler'
import { loadEnv } from '../src/env'
import { dbGeocodeCache, geocodeHandlers, geocoderFromEnv, runGeocodeTick } from '../src/geocode'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'

/** Vietnamese test input from code points: `{1ed9}` is U+1ED9 (no Vietnamese letters in source files). */
const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

/* Geocoding and dedupe jobs on PGlite (ADR 0037): targets, cache, outcomes, backoff, merges. */

const NOW = new Date('2026-12-09T00:00:00Z')
const now = () => NOW
const noNetwork: FetchLike = async () => {
  throw new Error('no network in tests')
}
// Vietnamese input as escapes (no Vietnamese letters in source files).
const HCM = vi('Th{e0}nh ph{1ed1} H{1ed3} Ch{ed} Minh')
const LE_LOI = vi('L{ea} L{1ee3}i')
const WARD = vi('T{e2}n Phong')

let rt: Runtime
let db: Database
const ids: Record<string, string> = {}

function candidate(ref: string, fields: [ObservationInput['field'], unknown][]): VenueCandidate {
  const at = '2026-12-01T00:00:00Z'
  const meta = {
    source: 'directory_site' as const,
    sourceRef: `https://dir.example/${ref}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  return {
    source: 'directory_site',
    sourceRef: meta.sourceRef,
    fetchedAt: at,
    observations: fields.map(([field, value]) => ({ field, value, ...meta })) as ObservationInput[],
  }
}

const hit = (over: Partial<GeocodeHit>): GeocodeHit => ({
  lat: 10.73,
  lng: 106.72,
  osm: 'way/1',
  placeRank: 26,
  category: 'highway',
  type: 'residential',
  addressType: 'road',
  name: LE_LOI,
  displayName: vi(`${LE_LOI}, Ph{1b0}{1edd}ng ${WARD}, ${HCM}`),
  address: { road: LE_LOI, suburb: vi(`Ph{1b0}{1edd}ng ${WARD}`), city: HCM },
  bbox: { south: 10.729, north: 10.731, west: 106.719, east: 106.721 },
  ...over,
})

const addrStreet = `12 ${LE_LOI}, P. ${WARD}, TP.HCM`
const addrWard = vi(`Ph{1b0}{1edd}ng ${WARD}, ${HCM}`)
const addrNone = '99 Nowhere Road, P. Nowhere Ward, TP.HCM'
const addrBusy = '1 Busy Road, P. Busy Ward, TP.HCM'

/** Raw reads through the PGlite client (the worker has no query builder of its own). */
async function rows<T>(text: string, params: unknown[] = []): Promise<T[]> {
  const client = (
    db as unknown as { $client: { query: (q: string, p: unknown[]) => Promise<{ rows: T[] }> } }
  ).$client
  return (await client.query(text, params)).rows
}

beforeAll(async () => {
  rt = await createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory' }), {
    fetch: noNetwork,
    blobs: memoryContentStore(),
    pollingIntervalSeconds: 1,
    log: () => {},
  })
  db = rt.db
  const seed = async (
    key: string,
    name: string,
    address: string,
    extra: [ObservationInput['field'], unknown][] = [],
  ) => {
    const r = await ingestCandidate(
      db,
      { kind: 'service', id: 'seed' },
      candidate(key, [['name', name], ['address', address], ...extra]),
      { now: NOW },
    )
    ids[key] = r.venueId!
  }
  await seed('street', 'Hoa Mai Arena', addrStreet)
  await seed('ward', 'Phuong Nam Sports', addrWard)
  await seed('none', 'Kim Ngan', addrNone)
  await seed('busy', 'Bao Long', addrBusy)
  await seed('pinned', 'Sao Mai', addrStreet, [
    ['location', { lat: 10.8, lng: 106.7, accuracyM: 10 }],
  ])
}, 120_000)

afterAll(async () => {
  await rt?.stop()
})

const ladder = (address: string, name: string) =>
  geocodeQueries(normalizeAddress(address), name).map((q) => q.q)

describe('runGeocodeTick', () => {
  let geocoder: Geocoder & { calls: string[] }

  test('geocodes every due venue, records levels, and leaves precise venues alone', async () => {
    const street = ladder(addrStreet, 'Hoa Mai Arena')
    const ward = ladder(addrWard, 'Phuong Nam Sports')
    const base = fakeGeocoder(
      {
        [street[1]!]: [hit({})],
        [ward[1]!]: [
          hit({
            category: 'boundary',
            type: 'administrative',
            addressType: 'suburb',
            placeRank: 12,
            address: { suburb: vi(`Ph{1b0}{1edd}ng ${WARD}`), city: HCM },
            bbox: { south: 10.7, north: 10.74, west: 106.7, east: 106.74 },
          }),
        ],
      },
      'nominatim',
    )
    geocoder = Object.assign(Object.create(base), {
      calls: base.calls,
      provider: 'nominatim',
      attribution: base.attribution,
      async search(req: { q: string }) {
        if (req.q.startsWith('1 Busy Road')) throw new CrawlError('upstream_rejected', false)
        return base.search(req)
      },
    })
    const r = await runGeocodeTick(db, geocoder, { now, maxRequests: 50 })
    expect(r).toMatchObject({
      targets: 4,
      geocoded: 2,
      noMatch: 1,
      failed: 1,
      deferred: 0,
      skipped: 0,
    })
    expect(r.levels).toEqual({ street: 1, ward: 1 })

    const g = await rows<{
      venue_id: string
      status: string
      level: string | null
      attempts: number
      last_error_code: string | null
      next_attempt_at: Date | null
    }>(
      'select venue_id, status, level, attempts, last_error_code, next_attempt_at from venue_geocodes',
    )
    const by = Object.fromEntries(g.map((x) => [x.venue_id, x]))
    expect(by[ids.street!]).toMatchObject({ status: 'geocoded', level: 'street' })
    expect(by[ids.ward!]).toMatchObject({ status: 'geocoded', level: 'ward' })
    expect(by[ids.none!]).toMatchObject({ status: 'no_match', level: null })
    expect(by[ids.busy!]).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'upstream_rejected',
    })
    expect(by[ids.pinned!]).toBeUndefined()
  })

  test('a street pin becomes the venue location; a ward pin stays a fact only', async () => {
    const v = await rows<{ id: string; has_location: boolean }>(
      'select id, location is not null as has_location from venues where id in ($1, $2)',
      [ids.street!, ids.ward!],
    )
    const loc = Object.fromEntries(v.map((x) => [x.id, x.has_location]))
    expect(loc[ids.street!]).toBe(true)
    expect(loc[ids.ward!]).toBe(false)
    const obs = await rows<{
      source: string
      extractor: string
      value: { method: string; level: string; accuracyM: number }
    }>(
      "select source, extractor, value from observations where venue_id = $1 and field = 'location'",
      [ids.ward!],
    )
    expect(obs).toHaveLength(1)
    expect(obs[0]).toMatchObject({
      source: 'geocoder',
      extractor: 'geocode:nominatim@v1',
      value: { method: 'geocode', level: 'ward' },
    })
    expect(obs[0]!.value.accuracyM).toBeGreaterThanOrEqual(500)
  })

  test('every answer is cached; a second tick sends nothing and changes nothing', async () => {
    const cached = await rows<{ n: number }>('select count(*)::int as n from geocode_cache')
    expect(cached[0]!.n).toBeGreaterThan(3)
    const calls = geocoder.calls.length
    const again = await runGeocodeTick(db, geocoder, { now, maxRequests: 50 })
    expect(again).toMatchObject({ targets: 0, requests: 0 })
    expect(geocoder.calls.length).toBe(calls)
  })

  test('a failure is retried after its backoff, from the cache where it can', async () => {
    const later = () => new Date(NOW.getTime() + 2 * 3_600_000)
    const r = await runGeocodeTick(db, geocoder, { now: later, maxRequests: 50 })
    expect(r).toMatchObject({ targets: 1, failed: 1 })
    const [row] = await rows<{ attempts: number }>(
      'select attempts from venue_geocodes where venue_id = $1',
      [ids.busy!],
    )
    expect(row!.attempts).toBe(2)
  })

  test('the request budget defers the rest of the ladder to the next tick', async () => {
    await ingestCandidate(
      db,
      { kind: 'service', id: 'seed' },
      candidate('late', [
        ['name', 'Late One'],
        ['address', `7 Late Road, P. ${WARD}, TP.HCM`],
      ]),
      { now: NOW },
    )
    const r = await runGeocodeTick(db, fakeGeocoder({}), { now, maxRequests: 1 })
    expect(r).toMatchObject({ targets: 1, deferred: 1, requests: 1, noMatch: 0 })
    const aborted = new AbortController()
    aborted.abort()
    expect(
      await runGeocodeTick(db, fakeGeocoder({}), { now, maxRequests: 10, signal: aborted.signal }),
    ).toMatchObject({ deferred: 1, requests: 0 })
  })

  test('a busy host (rate_limited) defers without recording a failure', async () => {
    const busy: Geocoder = {
      provider: 'nominatim',
      attribution: '',
      search: async () => {
        throw new CrawlError('rate_limited', true)
      },
    }
    expect(await runGeocodeTick(db, busy, { now, maxRequests: 10 })).toMatchObject({
      deferred: 1,
      failed: 0,
    })
  })

  test('cache rows that no longer parse are misses', async () => {
    const cache = dbGeocodeCache(db)
    await cache.put({
      key: 'a'.repeat(64),
      provider: 'nominatim',
      query: 'x',
      status: 'found',
      hits: [{ bad: true } as unknown as GeocodeHit],
      attribution: '',
      fetchedAt: NOW.toISOString(),
    })
    expect(await cache.get('a'.repeat(64))).toBeNull()
    expect(await cache.get('b'.repeat(64))).toBeNull()
  })
})

describe('job handlers', () => {
  test('venue_geocode only exists with a geocoder; venue_dedupe merges and refreshes search', async () => {
    const kicked: string[] = []
    const off = geocodeHandlers({
      db,
      geocoder: null,
      maxRequestsPerTick: 5,
      maxAutoMerges: 10,
      kick: async (j) => kicked.push(j),
    })
    expect(Object.keys(off)).toEqual(['venue_dedupe'])

    // Two listings of one pitch: the second shows the number only later, after ingest
    // already made it a venue of its own.
    const seedActor = { kind: 'service' as const, id: 'seed' }
    await ingestCandidate(
      db,
      seedActor,
      candidate('dup-a', [
        ['name', 'Thanh Cong Arena'],
        ['phone', '+84901000777'],
      ]),
      { now: NOW },
    )
    await ingestCandidate(db, seedActor, candidate('dup-b', [['name', 'San bong Thanh Cong']]), {
      now: NOW,
    })
    await ingestCandidate(
      db,
      seedActor,
      candidate('dup-b', [
        ['name', 'San bong Thanh Cong'],
        ['phone', '+84901000777'],
      ]),
      { now: NOW },
    )
    const ctx = { now, signal: new AbortController().signal, log: () => {} }
    const r = await off.venue_dedupe(ctx)
    expect(r).toMatchObject({ merged: 1 })
    expect(kicked).toEqual(['discovery_refresh'])
    expect(await off.venue_dedupe(ctx)).toMatchObject({ merged: 0, upserted: 0 })
    expect(kicked).toHaveLength(1)

    const on = geocodeHandlers({
      db,
      geocoder: fakeGeocoder({}),
      maxRequestsPerTick: 5,
      maxAutoMerges: 10,
      kick: async () => {},
    })
    const g = await on.venue_geocode!(ctx)
    expect(g).toMatchObject({ requests: expect.any(Number) })
  })

  test('geocoderFromEnv: off, public with policy spacing, or another instance', async () => {
    const env = loadEnv({ DATABASE_URL: 'pglite://memory' })
    expect(geocoderFromEnv(env, { fetch: noNetwork, limiter: memoryHostLimiter() })).toBeNull()
    const seen: string[] = []
    const limiter = {
      async reserve(host: string, interval: number) {
        seen.push(`${host}:${interval}`)
        return 0
      },
    }
    const fetchJson: FetchLike = async () =>
      new Response('[]', { headers: { 'content-type': 'application/json' } })
    const pub = geocoderFromEnv(
      loadEnv({ DATABASE_URL: 'pglite://memory', GEOCODER: 'nominatim' }),
      { fetch: fetchJson, limiter },
    )!
    await pub.search({ q: 'x' })
    const own = geocoderFromEnv(
      loadEnv({
        DATABASE_URL: 'pglite://memory',
        GEOCODER: 'nominatim',
        NOMINATIM_URL: 'https://geo.example.test',
        GEOCODE_INTERVAL_MS: '0',
      }),
      { fetch: fetchJson, limiter },
    )!
    await own.search({ q: 'x' })
    expect(seen).toEqual(['nominatim.openstreetmap.org:15000', 'geo.example.test:0'])
  })
})
