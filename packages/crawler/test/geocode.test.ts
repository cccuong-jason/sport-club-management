import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { CrawlError } from '../src/errors'
import {
  accuracyOf,
  coarser,
  fakeGeocoder,
  geocodeAddress,
  geocodeCacheKey,
  geocodeQueries,
  isPublicNominatim,
  judgeHit,
  levelOfHit,
  levelOfRank,
  memoryGeocodeCache,
  nominatimGeocoder,
  nominatimHit,
  nominatimIntervalMs,
  normalizeAddress,
  splitStreet,
  NOMINATIM_PUBLIC_URL,
  type GeocodeHit,
  type GeocodeQuery,
  type PlaceLocator,
  type PlaceVerdict,
} from '../src/geocode'
import fixture from './fixtures/nominatim/search.json'
import { fakeFetch, json, testHttp } from './helpers'

/** Vietnamese test input from code points: `{1ed9}` is U+1ED9 (no Vietnamese letters in source files). */
const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

// Vietnamese test input is written with escapes (no Vietnamese letters in source files).
const HCM = vi('Th{e0}nh ph{1ed1} H{1ed3} Ch{ed} Minh')
const LE_LOI = vi('L{ea} L{1ee3}i')
const TAN_PHONG = vi('T{e2}n Phong')
const TAN_HUNG = vi('T{e2}n H{1b0}ng')
const GO_VAP = vi('G{f2} V{1ea5}p')
const LANG_HA = vi('L{e1}ng H{1ea1}')

describe('splitStreet', () => {
  test.each([
    [`12 ${LE_LOI}`, '12', LE_LOI],
    [`12A ${LE_LOI}`, '12A', LE_LOI],
    [`12-14 ${LE_LOI}`, '12', LE_LOI],
    [`12 - 14B ${LE_LOI}`, '12', LE_LOI],
    [`12/3A ${LE_LOI}`, '12', LE_LOI],
    [`12/3/5, ${LE_LOI}`, '12', LE_LOI],
    [vi(`S{1ed1} 12 ${LE_LOI}`), '12', LE_LOI],
    [vi(`s{1ed1} nh{e0} 120-122 ${LE_LOI}`), '120', LE_LOI],
    [vi(`Ng{f5} 5 ${LANG_HA}`), '5', LANG_HA],
    [`Ng. 5 ${LANG_HA}`, '5', LANG_HA],
    [vi(`H{1ebb}m 51 ${LE_LOI}`), '51', LE_LOI],
    [vi(`Ki{1ec7}t 3 ${LE_LOI}`), '3', LE_LOI],
    [vi(`Ng{e1}ch 2/4 ${LE_LOI}`), '2', LE_LOI],
    [LE_LOI, null, LE_LOI],
    ['12', '12', null],
    ['', null, null],
  ])('%s', (input, house, road) => {
    expect(splitStreet(input)).toMatchObject({ houseNumber: house, road })
  })

  test('property: never throws, a house number is digits with an optional letter', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (s) => {
        const r = splitStreet(s)
        if (r.houseNumber !== null) expect(r.houseNumber).toMatch(/^\d{1,5}[A-Z]?$/)
      }),
    )
  })
})

describe('normalizeAddress', () => {
  test('abbreviated markers, a numbered ward and district, the city alias', () => {
    const a = normalizeAddress(`12-14 ${LE_LOI}, P.12, Q. ${GO_VAP}, TP.HCM`)
    expect(a).toMatchObject({
      houseNumber: '12',
      road: LE_LOI,
      ward: '12',
      wardNumbered: true,
      district: GO_VAP,
      provinceId: 'ho-chi-minh-city',
      provinceName: HCM,
      foreign: false,
    })
  })

  test('two-level address since 2025, and a former province mapped to the current one', () => {
    expect(normalizeAddress(vi(`${LE_LOI}, Ph{1b0}{1edd}ng ${TAN_PHONG}, ${HCM}`))).toMatchObject({
      houseNumber: null,
      road: LE_LOI,
      ward: TAN_PHONG,
      wardNumbered: false,
      district: null,
      provinceId: 'ho-chi-minh-city',
    })
    const merged = normalizeAddress(vi(`1 ${LE_LOI}, T{1ec9}nh B{ec}nh D{1b0}{1a1}ng`))
    expect(merged.provinceId).toBe('ho-chi-minh-city')
    expect(merged.legacyProvince).not.toBeNull()
  })

  test('the alley segment wins over a neighbourhood segment; foreign addresses are flagged', () => {
    const a = normalizeAddress(vi(`Khu ph{1ed1} 3, H{1ebb}m 51 ${LE_LOI}, P. ${TAN_PHONG}, TP.HCM`))
    expect(a).toMatchObject({ houseNumber: '51', road: LE_LOI })
    expect(normalizeAddress('1 Main St, Singapore').foreign).toBe(true)
    expect(normalizeAddress('').provinceId).toBeNull()
  })
})

describe('geocodeQueries', () => {
  const q = (raw: string, name?: string) => geocodeQueries(normalizeAddress(raw), name)

  test('name, house in the ward, house in the province, ward: at most four, no road alone', () => {
    // The former ward is asked for by the one that took it over.
    expect(q(`12 ${LE_LOI}, P. ${TAN_PHONG}, Q.7, TP.HCM`, 'Hoa Mai')).toEqual([
      { q: `Hoa Mai, ${TAN_HUNG}, ${HCM}`, kind: 'poi', level: 'house' },
      { q: `12 ${LE_LOI}, ${TAN_HUNG}, ${HCM}`, kind: 'address', level: 'house' },
      { q: `12 ${LE_LOI}, ${HCM}`, kind: 'address', level: 'house' },
      { q: `${TAN_HUNG}, ${HCM}`, kind: 'address', level: 'ward' },
    ])
  })

  test('no house is asked for on a numbered road, or deep in an alley', () => {
    for (const street of ['12 QL13', vi('12 {110}{1b0}{1edd}ng s{1ed1} 8'), `12/3/4 ${LE_LOI}`]) {
      expect(q(`${street}, P. ${TAN_PHONG}, Q.7, TP.HCM`).map((x) => x.level)).toEqual(['ward'])
    }
  })

  test('nothing without a province; foreign gets nothing', () => {
    expect(q(`12 ${LE_LOI}`, 'Hoa Mai')).toEqual([])
    expect(q('1 Main St, Singapore', 'x')).toEqual([])
  })

  test('property: never more than four queries, each with the province', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), fc.string({ maxLength: 20 }), (street, name) => {
        const all = q(`${street}, P.12, Q. ${GO_VAP}, TP.HCM`, name)
        expect(all.length).toBeLessThanOrEqual(4)
        for (const x of all) expect(x.q).toContain(HCM)
      }),
    )
  })
})

const hit = (over: Partial<GeocodeHit> = {}): GeocodeHit => ({
  lat: 10.73,
  lng: 106.72,
  osm: 'way/1',
  placeRank: 30,
  category: 'leisure',
  type: 'pitch',
  addressType: 'leisure',
  name: 'Hoa Mai',
  displayName: 'Hoa Mai',
  address: { road: LE_LOI, suburb: vi(`Ph{1b0}{1edd}ng ${TAN_PHONG}`), city: HCM },
  bbox: { south: 10.7299, north: 10.7301, west: 106.7199, east: 106.7201 },
  ...over,
})
const addr = normalizeAddress(`12 ${LE_LOI}, P. ${TAN_PHONG}, Q.7, TP.HCM`)
const IN: PlaceVerdict = { ok: true, by: 'outline' }
const OUT: PlaceVerdict = { ok: false, by: 'outline' }
const UNKNOWN: PlaceVerdict = { ok: false, by: 'none' }
const house = (number: string, road: string, over: Partial<GeocodeHit> = {}) =>
  hit({
    category: 'place',
    type: 'house',
    name: null,
    address: { house_number: number, road, city: HCM },
    ...over,
  })
const rung = (kind: GeocodeQuery['kind'], level: GeocodeQuery['level']): GeocodeQuery => ({
  q: 'x',
  kind,
  level,
})

describe('judging hits', () => {
  test('levels from place_rank, capped by the rung', () => {
    expect([30, 28, 27, 26, 25, 16, 15, 12, 8, 4].map(levelOfRank)).toEqual([
      'house',
      'house',
      'street',
      'street',
      'ward',
      'ward',
      'district',
      'district',
      'province',
      'province',
    ])
    expect(coarser('house', 'ward')).toBe('ward')
    expect(coarser('district', 'street')).toBe('district')
    expect(judgeHit(hit({ placeRank: 18 }), addr, rung('address', 'district'), IN).level).toBe(
      'district',
    )
  })

  test('accuracy from the bounding box, clamped per level', () => {
    expect(accuracyOf(hit(), 'house')).toBe(16)
    // One piece of a road says little about a house on it: never an exact place.
    expect(accuracyOf(hit({ bbox: null }), 'street')).toBe(1500)
    expect(accuracyOf(hit({ bbox: { south: 10, north: 11, west: 106, east: 107 } }), 'ward')).toBe(
      5000,
    )
  })

  test('a sports place by name is exact on the road of the address, coarse elsewhere', () => {
    const j = judgeHit(hit(), addr, rung('poi', 'house'), IN, 'Hoa Mai')
    expect(j).toMatchObject({ level: 'house', rejected: false, notes: [] })
    expect(j.confidence).toBeCloseTo(0.99, 2)
    const elsewhere = hit({ address: { road: 'Other', city: HCM } })
    expect(judgeHit(elsewhere, addr, rung('poi', 'house'), IN, 'Hoa Mai')).toMatchObject({
      level: 'street',
      rejected: false,
    })
  })

  test('a name query: another kind of place, another name or another place is rejected', () => {
    const poi = rung('poi', 'house')
    const cafe = hit({ category: 'amenity', type: 'cafe' })
    expect(judgeHit(cafe, addr, poi, IN, 'Hoa Mai').notes).toEqual(['not_a_sports_place'])
    expect(judgeHit(hit(), addr, poi, IN, 'Hoa Sen').notes).toEqual(['other_name'])
    expect(judgeHit(hit(), addr, poi, OUT, 'Hoa Mai')).toMatchObject({
      rejected: true,
      notes: ['other_place'],
    })
    expect(judgeHit(hit(), addr, poi, UNKNOWN, 'Hoa Mai').notes).toEqual(['place_unknown'])
  })

  test('a house: the road, the number, the place and the province must agree', () => {
    const at = rung('address', 'house')
    expect(judgeHit(house('12', LE_LOI), addr, at, IN)).toMatchObject({
      level: 'house',
      rejected: false,
    })
    const marked = vi(`{110}{1b0}{1edd}ng ${LE_LOI}`)
    expect(judgeHit(house('12', marked), addr, at, IN).rejected).toBe(false)
    expect(judgeHit(house('12', GO_VAP), addr, at, IN).notes).toEqual(['road_differs'])
    expect(judgeHit(house('14', LE_LOI), addr, at, IN).notes).toEqual(['house_differs'])
    expect(judgeHit(house('12', LE_LOI), addr, at, OUT).notes).toEqual(['other_place'])
    expect(judgeHit(house('12', LE_LOI), addr, at, UNKNOWN).notes).toEqual(['place_unknown'])
    const hanoi = house('12', LE_LOI, {
      address: { house_number: '12', road: LE_LOI, city: vi('H{e0} N{1ed9}i') },
    })
    expect(judgeHit(hanoi, addr, at, IN).notes).toEqual(['other_province'])
  })

  test('the house at the mouth of an alley is not the venue in it; the alley itself is', () => {
    const inAlley = normalizeAddress(`12/3 ${LE_LOI}, P. ${TAN_PHONG}, Q.7, TP.HCM`)
    const at = rung('address', 'house')
    expect(judgeHit(house('12', LE_LOI), inAlley, at, IN)).toMatchObject({
      level: 'street',
      rejected: false,
    })
    const alley = hit({
      category: 'highway',
      type: 'service',
      placeRank: 27,
      name: vi(`H{1ebb}m 12 ${LE_LOI}`),
      address: { road: vi(`H{1ebb}m 12 ${LE_LOI}`), city: HCM },
    })
    const j = judgeHit(alley, inAlley, at, IN)
    expect(j).toMatchObject({ level: 'house', rejected: false })
    expect(j.accuracyM).toBeGreaterThanOrEqual(150)
  })

  test('a ward only must not contradict; an unknown place or province costs confidence', () => {
    const ward = hit({
      category: 'boundary',
      type: 'administrative',
      placeRank: 12,
      addressType: 'suburb',
      address: {},
    })
    const at = rung('address', 'ward')
    expect(judgeHit(ward, addr, at, OUT).rejected).toBe(true)
    const j = judgeHit(ward, addr, at, UNKNOWN)
    expect(j).toMatchObject({ rejected: false, notes: ['province_unknown', 'place_unknown'] })
    expect(j.confidence).toBeLessThan(judgeHit(ward, addr, at, IN).confidence)
  })
})

describe('nominatim adapter', () => {
  const raw = {
    osm_type: 'way',
    osm_id: 42,
    lat: '10.7300',
    lon: '106.7200',
    category: 'leisure',
    type: 'pitch',
    place_rank: 30,
    addresstype: 'leisure',
    name: 'Hoa Mai',
    display_name: 'Hoa Mai, HCM',
    address: { road: LE_LOI, 'ISO3166-2-lvl4': 'VN-SG', extra: 3 },
    boundingbox: ['10.7299', '10.7301', '106.7199', '106.7201'],
  }

  test('maps jsonv2 places; drops malformed ones', () => {
    expect(nominatimHit(raw)).toEqual({
      lat: 10.73,
      lng: 106.72,
      osm: 'way/42',
      placeRank: 30,
      category: 'leisure',
      type: 'pitch',
      addressType: 'leisure',
      name: 'Hoa Mai',
      displayName: 'Hoa Mai, HCM',
      address: { road: LE_LOI, 'ISO3166-2-lvl4': 'VN-SG' },
      bbox: { south: 10.7299, north: 10.7301, west: 106.7199, east: 106.7201 },
    })
    expect(nominatimHit({ lat: 'x' })).toBeNull()
    expect(nominatimHit({ lat: 91, lon: 0 })).toBeNull()
    expect(nominatimHit({ lat: 1, lon: 2, class: 'place', name: '' })).toMatchObject({
      osm: null,
      placeRank: 30,
      category: 'place',
      name: null,
      bbox: null,
      address: {},
    })
  })

  test('sends one jsonv2 request for Vietnam with the User-Agent, no page budget', async () => {
    const f = fakeFetch(() => json([raw, { broken: true }]))
    let pages = 0
    const g = nominatimGeocoder({
      http: testHttp(f, {}, async () => (++pages, true)),
      email: 'ops@example.test',
    })
    const hits = await g.search({ q: `12 ${LE_LOI}` })
    expect(hits).toHaveLength(1)
    expect(pages).toBe(0)
    const u = new URL(f.calls[0]!.url)
    expect(`${u.origin}${u.pathname}`).toBe(`${NOMINATIM_PUBLIC_URL}/search`)
    expect(Object.fromEntries(u.searchParams)).toEqual({
      q: `12 ${LE_LOI}`,
      format: 'jsonv2',
      addressdetails: '1',
      countrycodes: 'vn',
      limit: '5',
      'accept-language': 'vi',
      email: 'ops@example.test',
    })
    expect((f.calls[0]!.init!.headers as Record<string, string>)['user-agent']).toBe(
      'test-crawler/1.0',
    )
    expect(g).toMatchObject({ provider: 'nominatim', attribution: expect.stringContaining('ODbL') })
  })

  test('a self-hosted base URL; bad answers are retryable errors', async () => {
    const f = fakeFetch(() => json({ error: 'x' }))
    const g = nominatimGeocoder({ http: testHttp(f), baseUrl: 'https://geo.example.test/' })
    await expect(g.search({ q: 'x', limit: 1 })).rejects.toMatchObject({
      code: 'geocoder_bad_response',
      retryable: true,
    })
    expect(f.calls[0]!.url).toMatch(/^https:\/\/geo\.example\.test\/search\?/)
    const bad = nominatimGeocoder({ http: testHttp(fakeFetch(() => new Response('<html>'))) })
    await expect(bad.search({ q: 'x' })).rejects.toBeInstanceOf(CrawlError)
  })

  test('policy spacing: 15 s for the public instance by default, never under 1 s', () => {
    expect(isPublicNominatim(NOMINATIM_PUBLIC_URL)).toBe(true)
    expect(isPublicNominatim('https://geo.example.test')).toBe(false)
    expect(nominatimIntervalMs(NOMINATIM_PUBLIC_URL)).toBe(15_000)
    expect(nominatimIntervalMs(NOMINATIM_PUBLIC_URL, 10)).toBe(1_000)
    expect(nominatimIntervalMs(NOMINATIM_PUBLIC_URL, 60_000)).toBe(60_000)
    expect(nominatimIntervalMs('https://geo.example.test')).toBe(1_000)
    expect(nominatimIntervalMs('https://geo.example.test', 0)).toBe(0)
  })
})

describe('geocodeAddress', () => {
  const NOW = () => new Date('2026-12-09T00:00:00Z')
  const ladder = geocodeQueries(addr, 'Hoa Mai').map((x) => x.q)
  const inside: PlaceLocator = {
    locate: async (points) => ({ distancesM: points.map(() => 0), missing: [] }),
  }
  const wardHit = hit({
    placeRank: 12,
    category: 'boundary',
    type: 'administrative',
    addressType: 'suburb',
    address: { suburb: vi(`Ph{1b0}{1edd}ng ${TAN_PHONG}`), city: HCM },
  })

  test('walks the ladder to the first exact hit and caches every answer', async () => {
    const g = fakeGeocoder({ [ladder[2]!]: [house('12', LE_LOI)] })
    const cache = memoryGeocodeCache()
    const opts = { geocoder: g, cache, locator: inside, now: NOW }
    const r = await geocodeAddress(addr, 'Hoa Mai', opts)
    expect(r).toMatchObject({
      status: 'geocoded',
      level: 'house',
      placeBy: 'outline',
      query: ladder[2],
      requests: 3,
      tried: 3,
      complete: true,
      provider: 'fake',
      fetchedAt: '2026-12-09T00:00:00.000Z',
    })
    expect(g.calls).toEqual(ladder.slice(0, 3))
    // A second run is answered from the cache: no request.
    expect(await geocodeAddress(addr, 'Hoa Mai', opts)).toMatchObject({ requests: 0, tried: 3 })
    expect(g.calls).toHaveLength(3)
  })

  test('a house on another road is refused and the walk goes on to the ward', async () => {
    const g = fakeGeocoder({
      [ladder[1]!]: [house('12', GO_VAP)],
      [ladder[3]!]: [wardHit],
    })
    const r = await geocodeAddress(addr, 'Hoa Mai', {
      geocoder: g,
      cache: memoryGeocodeCache(),
      locator: inside,
    })
    expect(r).toMatchObject({ status: 'geocoded', level: 'ward', rejected: { road_differs: 1 } })
  })

  test('a coarse pin does not end the search for a finer one', async () => {
    const road = hit({
      placeRank: 26,
      category: 'highway',
      type: 'residential',
      address: { road: LE_LOI, city: HCM },
    })
    const answers = { [ladder[1]!]: [road], [ladder[2]!]: [house('12', LE_LOI)] }
    const run = (a: Record<string, GeocodeHit[]>) =>
      geocodeAddress(addr, null, {
        geocoder: fakeGeocoder(a),
        cache: memoryGeocodeCache(),
        locator: inside,
      })
    expect(await run(answers)).toMatchObject({ level: 'house', query: ladder[2] })
    expect(await run({ [ladder[1]!]: [road] })).toMatchObject({ level: 'street', requests: 2 })
  })

  test('without a geocoder only the cache speaks, and what is missing is said', async () => {
    const cache = memoryGeocodeCache()
    const none = await geocodeAddress(addr, 'Hoa Mai', { geocoder: null, provider: 'fake', cache })
    expect(none).toMatchObject({ status: 'no_match', requests: 0, reason: 'not_asked' })
    const g = fakeGeocoder({ [ladder[3]!]: [wardHit] })
    await geocodeAddress(addr, null, { geocoder: g, cache, locator: inside })
    const cached = await geocodeAddress(addr, 'Hoa Mai', {
      geocoder: null,
      provider: 'fake',
      cache,
      locator: inside,
    })
    expect(cached).toMatchObject({ status: 'geocoded', level: 'ward', complete: false })
  })

  test('stops at the request budget; nothing to ask is no_query', async () => {
    const g = fakeGeocoder({})
    const r = await geocodeAddress(addr, 'Hoa Mai', {
      geocoder: g,
      cache: memoryGeocodeCache(),
      maxRequests: 2,
    })
    expect(r).toMatchObject({ status: 'no_match', requests: 2, tried: 2, reason: 'not_asked' })
    expect(
      await geocodeAddress(normalizeAddress('nowhere'), null, {
        geocoder: g,
        cache: memoryGeocodeCache(),
      }),
    ).toMatchObject({ status: 'no_match', requests: 0, tried: 0, reason: 'no_query' })
  })

  test('a name matching places far apart places none; one place mapped twice does', async () => {
    const run = (hits: GeocodeHit[]) =>
      geocodeAddress(addr, 'Hoa Mai', {
        geocoder: fakeGeocoder({ [ladder[0]!]: hits }),
        cache: memoryGeocodeCache(),
        locator: inside,
      })
    expect(await run([hit(), hit({ lat: 10.75, osm: 'way/2' })])).toMatchObject({
      status: 'no_match',
      rejected: { ambiguous: 1 },
    })
    expect(await run([hit(), hit({ lat: 10.7305, osm: 'node/2' })])).toMatchObject({
      status: 'geocoded',
      level: 'house',
      osm: 'way/1',
    })
  })

  test('weak hits are skipped; geocoder errors propagate', async () => {
    const weak = hit({ placeRank: 18, category: 'boundary', type: 'administrative', address: {} })
    const r = await geocodeAddress(addr, null, {
      geocoder: fakeGeocoder({ [ladder[3]!]: [weak] }),
      cache: memoryGeocodeCache(),
      minConfidence: 0.3,
    })
    expect(r).toMatchObject({ status: 'no_match', reason: 'no_hit' })
    const failing = {
      provider: 'x',
      attribution: '',
      search: async () => {
        throw new CrawlError('upstream_busy', true)
      },
    }
    await expect(
      geocodeAddress(addr, null, { geocoder: failing, cache: memoryGeocodeCache() }),
    ).rejects.toMatchObject({ code: 'upstream_busy' })
  })

  test('cache keys are stable per provider and query', () => {
    expect(geocodeCacheKey('nominatim', ' a ')).toBe(geocodeCacheKey('nominatim', 'a'))
    expect(geocodeCacheKey('nominatim', 'a')).not.toBe(geocodeCacheKey('photon', 'a'))
    expect(geocodeCacheKey('nominatim', 'a')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('recorded Nominatim answers (fixture, ODbL)', () => {
  const recorded = fixture.responses as Record<string, { q: string; body: unknown[] }>
  const answer = (label: string) => recorded[label]!
  const replay = () =>
    nominatimGeocoder({
      http: testHttp(
        fakeFetch((url) => {
          const q = new URL(url).searchParams.get('q')
          const hit = Object.values(recorded).find((r) => r.q === q)
          return json(hit ? hit.body : [])
        }),
      ),
    })

  test('every recorded place parses, with its licence-bearing source kept out of the hit', async () => {
    for (const r of Object.values(recorded)) {
      expect(r.body.map(nominatimHit).every((h) => h !== null)).toBe(true)
    }
    expect(JSON.stringify(fixture)).toContain('ODbL')
  })

  test('levels: a post-2025 ward boundary is a ward, a former district is a district', async () => {
    const g = replay()
    const ward = (await g.search({ q: answer('ward').q }))[0]!
    expect(ward).toMatchObject({ category: 'boundary', placeRank: 12, addressType: 'suburb' })
    expect(levelOfHit(ward)).toBe('ward')
    const commune = (await g.search({ q: answer('commune').q }))[0]!
    expect(levelOfHit(commune)).toBe('ward')
    const former = (await g.search({ q: answer('former-district').q }))[0]!
    expect(levelOfHit(former)).toBe('district')
    const street = (await g.search({ q: answer('street').q }))[0]!
    expect(levelOfHit(street)).toBe('street')
  })

  test('end to end: a two-level address resolves to its street, the right ward first', async () => {
    const a = normalizeAddress(
      answer('street').q.replace(/^12 /, '12 ').replace(', S', vi(', Ph{1b0}{1edd}ng S')),
    )
    const r = await geocodeAddress(a, null, { geocoder: replay(), cache: memoryGeocodeCache() })
    expect(r).toMatchObject({ status: 'geocoded', level: 'street', requests: 2 })
    if (r.status !== 'geocoded') throw new Error('unreachable')
    expect(r.confidence).toBeCloseTo(0.65, 2)
    expect(r.accuracyM).toBeGreaterThanOrEqual(1500)
  })

  test('end to end: the stadium by name, its ward found in the display name', async () => {
    const q = answer('stadium').q
    const [name, ward, province] = q.split(', ')
    const road = vi('L{ea} {110}{1ee9}c Th{1ecd}')
    const a = normalizeAddress(vi(`${road}, Ph{1b0}{1edd}ng ${ward}, ${province}`))
    const r = await geocodeAddress(a, name!, { geocoder: replay(), cache: memoryGeocodeCache() })
    expect(r).toMatchObject({ status: 'geocoded', level: 'house', query: q })
    if (r.status !== 'geocoded') throw new Error('unreachable')
    expect(r.confidence).toBeCloseTo(0.9, 2)
  })

  test('a ward query: the ward itself wins over a neighbourhood of the same name elsewhere', async () => {
    const q = answer('ward').q
    const a = normalizeAddress(vi(`Ph{1b0}{1edd}ng ${q}`))
    const r = await geocodeAddress(a, null, { geocoder: replay(), cache: memoryGeocodeCache() })
    expect(r).toMatchObject({ status: 'geocoded', level: 'ward' })
    if (r.status !== 'geocoded') throw new Error('unreachable')
    expect(r.accuracyM).toBeGreaterThanOrEqual(500)
  })
})
