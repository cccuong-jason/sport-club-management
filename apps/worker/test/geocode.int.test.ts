import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ingestCandidate, recomputeVenueTruth, recordGeocode, type Database } from '@scm/core'
import type { ObservationInput, VenueCandidate } from '@scm/contract'
import {
  CrawlError,
  fakeGeocoder,
  geocodeCacheKey,
  geocodeQueries,
  memoryHostLimiter,
  normalizeAddress,
  type FetchLike,
  type GeocodeHit,
  type Geocoder,
} from '@scm/crawler'
import { loadEnv } from '../src/env'
import {
  dbGeocodeCache,
  geocodeHandlers,
  geocoderFromEnv,
  rejudgeGeocodes,
  runGeocodeTick,
} from '../src/geocode'
import { geocodeRejudgeMain } from '../src/geocode-rejudge-cli'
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
const WARD = vi('T{e2}n H{1b0}ng')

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

/** The house of the address, as the geocoder gives it. */
const houseHit = (over: Partial<GeocodeHit> = {}) =>
  hit({
    placeRank: 30,
    category: 'place',
    type: 'house',
    addressType: 'place',
    name: null,
    address: {
      house_number: '12',
      road: LE_LOI,
      suburb: vi(`Ph{1b0}{1edd}ng ${WARD}`),
      city: HCM,
    },
    bbox: null,
    ...over,
  })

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
const addrBusy = `1 Busy Road, P. ${WARD}, TP.HCM`
const addrRoad = `14 ${LE_LOI}, P. ${WARD}, TP.HCM`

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
  await seed('road', 'Minh Khai', addrRoad)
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
    const road = ladder(addrRoad, 'Minh Khai')
    const base = fakeGeocoder(
      {
        [street[1]!]: [houseHit()],
        // The road is known, the house is not; the next answer has the number on another road.
        [road[1]!]: [hit({})],
        [road[2]!]: [
          houseHit({ address: { house_number: '14', road: 'Hai Ba Trung', city: HCM } }),
        ],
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
      targets: 5,
      geocoded: 3,
      noMatch: 1,
      failed: 1,
      deferred: 0,
      skipped: 0,
    })
    expect(r.levels).toEqual({ house: 1, street: 1, ward: 1 })
    expect(r.rejected).toEqual({ road_differs: 1 })
    // No outlines in this database: the ward named in the answer decided.
    expect(r.placedByName).toBe(3)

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
    expect(by[ids.street!]).toMatchObject({ status: 'geocoded', level: 'house' })
    expect(by[ids.ward!]).toMatchObject({ status: 'geocoded', level: 'ward' })
    expect(by[ids.none!]).toMatchObject({ status: 'no_match', level: null })
    expect(by[ids.busy!]).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'upstream_rejected',
    })
    expect(by[ids.pinned!]).toBeUndefined()
  })

  test('a house becomes the venue location; a street or ward pin stays a fact only', async () => {
    const v = await rows<{ id: string; has_location: boolean }>(
      'select id, location is not null as has_location from venues where id in ($1, $2, $3)',
      [ids.street!, ids.ward!, ids.road!],
    )
    const loc = Object.fromEntries(v.map((x) => [x.id, x.has_location]))
    expect(loc[ids.street!]).toBe(true)
    expect(loc[ids.ward!]).toBe(false)
    expect(loc[ids.road!]).toBe(false)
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
      extractor: 'geocode:nominatim@v2',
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

describe('judging again (ADR 0098)', () => {
  // The first wrong pin in production: house 69 of another road, six kilometres away.
  const DUC_THANG = vi('{110}{1ee9}c Th{1eaf}ng')
  const HANOI = vi('H{e0} N{1ed9}i')
  const address = vi(
    `69 {110}. ${DUC_THANG}, Ph{1b0}{1edd}ng ${DUC_THANG}, Qu{1ead}n B{1eaf}c T{1eeb} Li{ea}m, ${HANOI}`,
  )
  const query = vi(`69 {110}. ${DUC_THANG}, ${DUC_THANG}, ${HANOI}`)
  const wrong = houseHit({
    lat: 21.0365,
    lng: 105.7828,
    osm: 'way/1507590268',
    address: {
      house_number: '69',
      road: vi('{110}{1b0}{1edd}ng Xu{e2}n Th{1ee7}y'),
      suburb: vi('Ph{1b0}{1edd}ng C{1ea7}u Gi{1ea5}y'),
      city: HANOI,
    },
  })
  const key = geocodeCacheKey('nominatim', query)
  const actor = { kind: 'service' as const, id: 'seed' }
  const geocodes = { kind: 'service' as const, id: 'geocode' }
  const made: string[] = []
  const located = async (id: string) =>
    (
      await rows<{ lat: number | null }>(
        'select ST_Y(location::geometry) as lat from venues where id = $1',
        [id],
      )
    )[0]!.lat
  const count = async (text: string, params: unknown[] = []) =>
    (await rows<{ n: number }>(`select count(*)::int as n from ${text}`, params))[0]!.n

  beforeAll(async () => {
    await dbGeocodeCache(db).put({
      key,
      provider: 'nominatim',
      query,
      status: 'found',
      hits: [wrong],
      attribution: 'ODbL',
      fetchedAt: NOW.toISOString(),
    })
    for (const ref of ['wrong-pin', 'two-pins']) {
      const r = await ingestCandidate(
        db,
        actor,
        candidate(ref, [
          ['name', `${ref} arena`],
          ['address', address],
        ]),
        { now: NOW },
      )
      made.push(r.venueId!)
      // As the first rules recorded it.
      const rec = await recordGeocode(
        db,
        geocodes,
        r.venueId!,
        address,
        {
          status: 'geocoded',
          lat: wrong.lat,
          lng: wrong.lng,
          level: 'house',
          accuracyM: 15,
          confidence: 0.3,
          provider: 'nominatim',
          cacheKey: key,
          fetchedAt: NOW.toISOString(),
          requests: 2,
        },
        { now: NOW },
      )
      expect(rec).toMatchObject({ recorded: true, insertedObservations: 1 })
    }
    await ingestCandidate(
      db,
      actor,
      candidate('two-pins', [
        ['name', 'two-pins arena'],
        ['location', { lat: 21.0722, lng: 105.7763, accuracyM: 20 }],
      ]),
      { now: NOW },
    )
  })

  test('a dry run says what would happen and writes nothing', async () => {
    expect(await located(made[0]!)).toBeCloseTo(21.0365, 4)
    const out: string[] = []
    const code = await geocodeRejudgeMain(
      ['--dry-run'],
      { DATABASE_URL: 'pglite://memory' },
      { out: (x) => out.push(x), err: () => {} },
      { open: async () => ({ db, close: async () => {} }), now },
    )
    expect(code).toBe(0)
    expect(JSON.parse(out.join(''))).toMatchObject({
      dryRun: true,
      judged: 2,
      noMatch: 2,
      rejected: { road_differs: 2 },
    })
    expect(await located(made[0]!)).toBeCloseTo(21.0365, 4)
  })

  test('the wrong pin stops counting, without a request and without deleting a word', async () => {
    const observations = await count('observations')
    const cached = await count('geocode_cache')
    const r = await rejudgeGeocodes(db, { now })
    expect(r).toMatchObject({
      judged: 2,
      geocoded: 0,
      noMatch: 2,
      lostLocation: 1,
      toAskAgain: 2,
      skipped: 0,
      rejected: { road_differs: 2 },
    })
    expect(await located(made[0]!)).toBeNull()
    expect(await count("venue_facts where field = 'location' and venue_id = $1", [made[0]!])).toBe(
      0,
    )
    // The other source's pin stays, and is the only one left.
    expect(await located(made[1]!)).toBeCloseTo(21.0722, 4)
    expect(await count('observations')).toBe(observations)
    expect(await count('geocode_cache')).toBe(cached)
  })

  test('a second run finds nothing, and the daily recompute does not bring the pin back', async () => {
    expect(await rejudgeGeocodes(db, { now })).toMatchObject({ judged: 0, lostLocation: 0 })
    await recomputeVenueTruth(db, actor, { now: NOW })
    expect(await located(made[0]!)).toBeNull()
    expect(await located(made[1]!)).toBeCloseTo(21.0722, 4)
  })

  test('with the geocoder on again, the venue is asked about with the new queries', async () => {
    const asked = ladder(address, 'wrong-pin arena')
    const right = houseHit({
      lat: 21.0725,
      lng: 105.776,
      address: {
        house_number: '69',
        road: vi(`{110}{1b0}{1edd}ng ${DUC_THANG}`),
        suburb: vi('Ph{1b0}{1edd}ng {110}{f4}ng Ng{1ea1}c'),
        city: HANOI,
      },
    })
    const g = fakeGeocoder({ [asked[1]!]: [right] }, 'nominatim')
    await runGeocodeTick(db, g, { now, maxRequests: 50 })
    expect(g.calls).toEqual(expect.arrayContaining(asked.slice(0, 2)))
    expect(await located(made[0]!)).toBeCloseTo(21.0725, 4)
  })

  test('usage errors do not open the database', async () => {
    const err: string[] = []
    const io = { out: () => {}, err: (x: string) => err.push(x) }
    const open = async () => {
      throw new Error('opened')
    }
    expect(await geocodeRejudgeMain(['--nope'], {}, io, { open })).toBe(2)
    expect(await geocodeRejudgeMain(['--help'], {}, io, { open })).toBe(0)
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
