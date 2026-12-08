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
    expect(splitStreet(input)).toEqual({ houseNumber: house, road })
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

  test('the full ladder for a named ward, most precise first', () => {
    expect(q(`12 ${LE_LOI}, P. ${TAN_PHONG}, Q.7, TP.HCM`, 'Hoa Mai')).toEqual([
      { q: `Hoa Mai, ${TAN_PHONG}, ${HCM}`, kind: 'poi', level: 'house' },
      { q: `12 ${LE_LOI}, ${TAN_PHONG}, ${HCM}`, kind: 'address', level: 'house' },
      { q: `${LE_LOI}, ${TAN_PHONG}, ${HCM}`, kind: 'address', level: 'street' },
      { q: `${TAN_PHONG}, ${HCM}`, kind: 'address', level: 'ward' },
      { q: vi(`Qu{1ead}n 7, ${HCM}`), kind: 'address', level: 'district' },
    ])
  })

  test('a numbered ward only travels with its district; the name query skips it', () => {
    expect(q(`12 ${LE_LOI}, P.12, Q. ${GO_VAP}, TP.HCM`, 'Hoa Mai').map((x) => x.q)).toEqual([
      `Hoa Mai, ${GO_VAP}, ${HCM}`,
      vi(`12 ${LE_LOI}, Ph{1b0}{1edd}ng 12, ${GO_VAP}, ${HCM}`),
      vi(`${LE_LOI}, Ph{1b0}{1edd}ng 12, ${GO_VAP}, ${HCM}`),
      `${GO_VAP}, ${HCM}`,
    ])
    expect(q(`12 ${LE_LOI}, P.12, TP.HCM`).map((x) => x.q)).toEqual([])
    expect(q(`12 ${LE_LOI}, P.12, TP.HCM`, 'Hoa Mai').map((x) => x.q)).toEqual([`Hoa Mai, ${HCM}`])
  })

  test('district without ward; nothing without a province; foreign gets nothing', () => {
    expect(q(`12 ${LE_LOI}, Q. ${GO_VAP}, TP.HCM`).map((x) => x.level)).toEqual([
      'house',
      'street',
      'district',
    ])
    expect(q(`12 ${LE_LOI}`, 'Hoa Mai')).toEqual([])
    expect(q('1 Main St, Singapore', 'x')).toEqual([])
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
    expect(judgeHit(hit({ placeRank: 18 }), addr, rung('address', 'district')).level).toBe(
      'district',
    )
  })

  test('accuracy from the bounding box, clamped per level', () => {
    expect(accuracyOf(hit(), 'house')).toBe(16)
    expect(accuracyOf(hit({ bbox: null }), 'street')).toBe(50)
    expect(accuracyOf(hit({ bbox: { south: 10, north: 11, west: 106, east: 107 } }), 'ward')).toBe(
      5000,
    )
  })

  test('a sports place by name, in the right ward and province, is confident', () => {
    const j = judgeHit(hit(), addr, rung('poi', 'house'))
    expect(j).toMatchObject({ level: 'house', rejected: false, notes: [] })
    expect(j.confidence).toBeCloseTo(0.99, 2)
  })

  test('a name query that lands on something else is rejected', () => {
    expect(
      judgeHit(hit({ category: 'amenity', type: 'cafe' }), addr, rung('poi', 'house')),
    ).toMatchObject({
      rejected: true,
      notes: ['not_a_sports_place'],
    })
    expect(
      judgeHit(hit({ category: 'sport', type: 'soccer' }), addr, rung('poi', 'house')).rejected,
    ).toBe(false)
  })

  test('another province is rejected; an unknown province, ward or road costs confidence', () => {
    expect(
      judgeHit(hit({ address: { city: vi('H{e0} N{1ed9}i') } }), addr, rung('address', 'house')),
    ).toMatchObject({ rejected: true, notes: expect.arrayContaining(['other_province']) })
    const unknown = judgeHit(
      hit({ placeRank: 26, category: 'highway', address: { road: 'Other', suburb: 'Elsewhere' } }),
      addr,
      rung('address', 'street'),
    )
    expect(unknown.notes).toEqual(['province_unknown', 'ward_differs', 'road_differs'])
    expect(unknown.confidence).toBeCloseTo(0.65 * 0.7 * 0.6 * 0.5, 3)
    expect(judgeHit(hit({ address: { city: HCM } }), addr, rung('address', 'house')).notes).toEqual(
      ['road_differs'],
    )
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

  test('walks the ladder to the first accepted hit and caches every answer', async () => {
    const g = fakeGeocoder({
      [ladder[2]!]: [hit({ placeRank: 26, category: 'highway', type: 'residential' })],
    })
    const cache = memoryGeocodeCache()
    const r = await geocodeAddress(addr, 'Hoa Mai', { geocoder: g, cache, now: NOW })
    expect(r).toMatchObject({
      status: 'geocoded',
      level: 'street',
      query: ladder[2],
      requests: 3,
      tried: 3,
      provider: 'fake',
      fetchedAt: '2026-12-09T00:00:00.000Z',
    })
    expect(g.calls).toEqual(ladder.slice(0, 3))
    expect([...cache.entries.values()].map((e) => e.status)).toEqual([
      'not_found',
      'not_found',
      'found',
    ])
    // A second run is answered from the cache: no request.
    const again = await geocodeAddress(addr, 'Hoa Mai', { geocoder: g, cache, now: NOW })
    expect(again).toMatchObject({ status: 'geocoded', requests: 0, tried: 3 })
    expect(g.calls).toHaveLength(3)
  })

  test('stops at the request budget; nothing to ask is no_query', async () => {
    const g = fakeGeocoder({})
    const r = await geocodeAddress(addr, 'Hoa Mai', {
      geocoder: g,
      cache: memoryGeocodeCache(),
      maxRequests: 2,
    })
    expect(r).toEqual({ status: 'no_match', requests: 2, tried: 2, reason: 'no_hit' })
    expect(
      await geocodeAddress(normalizeAddress('nowhere'), null, {
        geocoder: g,
        cache: memoryGeocodeCache(),
      }),
    ).toEqual({ status: 'no_match', requests: 0, tried: 0, reason: 'no_query' })
  })

  test('a generic name matching sports places far apart places none; one place mapped twice does', async () => {
    const far = fakeGeocoder({
      [ladder[0]!]: [hit(), hit({ lat: 10.75, osm: 'way/2' })],
    })
    const r = await geocodeAddress(addr, 'Hoa Mai', {
      geocoder: far,
      cache: memoryGeocodeCache(),
      maxRequests: 1,
    })
    expect(r.status).toBe('no_match')
    const twice = fakeGeocoder({ [ladder[0]!]: [hit(), hit({ lat: 10.7305, osm: 'node/2' })] })
    expect(
      await geocodeAddress(addr, 'Hoa Mai', { geocoder: twice, cache: memoryGeocodeCache() }),
    ).toMatchObject({ status: 'geocoded', level: 'house', osm: 'way/1' })
  })

  test('rejected and weak hits are skipped; geocoder errors propagate', async () => {
    const g = fakeGeocoder({
      [ladder[1]!]: [hit({ address: { city: vi('H{e0} N{1ed9}i') } })],
      [ladder[3]!]: [
        hit({ placeRank: 18, category: 'boundary', type: 'administrative', address: {} }),
      ],
    })
    const r = await geocodeAddress(addr, null, {
      geocoder: g,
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
    expect(r).toMatchObject({ status: 'geocoded', level: 'street', requests: 1 })
    if (r.status !== 'geocoded') throw new Error('unreachable')
    expect(r.confidence).toBeGreaterThan(0.65)
    expect(r.accuracyM).toBeLessThanOrEqual(500)
  })

  test('end to end: the stadium by name, its ward found in the display name', async () => {
    const q = answer('stadium').q
    const [name, ward, province] = q.split(', ')
    const a = normalizeAddress(vi(`Ph{1b0}{1edd}ng ${ward}, ${province}`))
    const r = await geocodeAddress(a, name!, { geocoder: replay(), cache: memoryGeocodeCache() })
    expect(r).toMatchObject({ status: 'geocoded', level: 'house', query: q })
    if (r.status !== 'geocoded') throw new Error('unreachable')
    expect(r.confidence).toBeGreaterThan(0.9)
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
