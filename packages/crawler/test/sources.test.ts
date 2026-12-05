import { describe, expect, test } from 'vitest'
import { Area, gridCells } from '../src/area'
import { CrawlError } from '../src/errors'
import {
  buildSources,
  googlePlacesAdapter,
  mapOverpass,
  overpassQuery,
  osmAdapter,
  placesOpeningHours,
  webPageAdapter,
  type RawDocument,
} from '../src/sources'
import { fakeFetch, fixture, fixtureJson, html, json, now, stored, testHttp } from './helpers'

const area = Area.parse({
  id: 'test-area',
  name: 'Test',
  bbox: { south: 10.7, west: 106.7, north: 10.75, east: 106.75 },
  cellSizeKm: 3,
  seeds: ['https://epsilon.example/'],
})

/** Context fields an area-granular discovery does not use. */
const unitless = { province: null, unit: null, cursor: null, checkpoint: async () => {} }

const byField = (c: { observations: { field: string; value: unknown }[] }, field: string) =>
  c.observations.filter((o) => o.field === field).map((o) => o.value)

describe('osm', () => {
  test('query covers the bbox, or the polygon when there is one', () => {
    expect(overpassQuery(area)).toContain('(10.7,106.7,10.75,106.75)')
    expect(overpassQuery(area)).toContain('out center meta')
    const poly = Area.parse({
      ...area,
      polygon: [
        [10.7, 106.7],
        [10.7, 106.75],
        [10.75, 106.7],
      ],
    })
    expect(overpassQuery(poly)).toContain('poly:"10.7 106.7 10.7 106.75 10.75 106.7"')
  })

  test('discover posts the query once and stores the response without editor identities', async () => {
    const f = fakeFetch(
      () =>
        new Response(fixture('overpass-district.json'), {
          headers: { 'content-type': 'application/json' },
        }),
    )
    const res = await osmAdapter().discover({
      http: testHttp(f),
      area,
      cell: null,
      ...unitless,
      keywords: [],
      now,
    })
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0]!.init!.method).toBe('POST')
    expect(String(f.calls[0]!.init!.body)).toMatch(/^data=/)
    expect(res.refs).toEqual([])
    expect(res.documents).toHaveLength(1)
    const text = new TextDecoder().decode(res.documents[0]!.bytes)
    expect(text).not.toMatch(/"user"|"uid"|"changeset"|some_mapper/)
    expect(res.documents[0]!.publishedAt).toBe('2026-12-01T10:00:00Z')
  })

  test('discover turns a non-JSON answer into a retryable error', async () => {
    const f = fakeFetch(() => html('<html>busy</html>'))
    const err = await osmAdapter()
      .discover({ http: testHttp(f), area, cell: null, ...unitless, keywords: [], now })
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'upstream_invalid', retryable: true })
  })

  test('maps named pitches to candidates and skips unnamed ones', () => {
    const doc: RawDocument = {
      source: 'osm',
      sourceRef: 'overpass:test-area',
      url: null,
      kind: 'osm-overpass',
      contentType: 'application/json',
      bytes: new TextEncoder().encode(fixture('overpass-district.json')),
      httpStatus: 200,
      fetchedAt: now().toISOString(),
      publishedAt: null,
    }
    const r = mapOverpass(stored(doc))
    expect(r.candidates.map((c) => c.sourceRef)).toEqual(['way/1001', 'node/2002', 'relation/4004'])
    expect(r.skipped).toContain('unnamed')

    const [alpha, beta, gamma] = r.candidates
    expect(byField(alpha!, 'name')).toEqual(['Alpha Football Pitch'])
    expect(byField(alpha!, 'phone')).toEqual(['+84912345678', '+842838234567'])
    expect(byField(alpha!, 'location')).toEqual([{ lat: 10.7301, lng: 106.7202, accuracyM: 50 }])
    expect(byField(alpha!, 'lighting')).toEqual([true])
    expect(byField(alpha!, 'surface')).toEqual(['artificial_grass'])
    expect(byField(alpha!, 'address')).toEqual(['12 Example Street, District 7, Ho Chi Minh City'])
    expect(byField(alpha!, 'opening_hours')).toEqual([
      [
        { days: [1, 2, 3, 4, 5], open: '06:00', close: '22:00' },
        { days: [0, 6], open: '05:00', close: '23:00' },
      ],
    ])
    // observedAt is the element's last edit; fetchedAt is ours.
    expect(alpha!.observations[0]).toMatchObject({
      observedAt: '2025-06-10T08:30:00.000Z',
      fetchedAt: '2026-12-03T08:00:00.000Z',
      extractor: 'osm-v1',
      source: 'osm',
    })

    expect(byField(beta!, 'name')).toEqual(['Beta Futsal'])
    expect(byField(beta!, 'phone')).toEqual([]) // 1900 numbers have no E.164 form
    expect(byField(beta!, 'pitch_types')).toEqual([['5']])
    expect(byField(beta!, 'location')).toEqual([{ lat: 10.7123, lng: 106.7011, accuracyM: 15 }])

    expect(byField(gamma!, 'website')).toEqual(['https://facebook.com/gamma.example'])
    expect(byField(gamma!, 'opening_hours')).toEqual([]) // "PH off" is not understood: no guess
    expect(byField(gamma!, 'lighting')).toEqual([])
  })
})

describe('google_places', () => {
  const key = 'test-key-not-real'

  test('without a key the source is disabled with a code', async () => {
    const a = googlePlacesAdapter({ apiKey: undefined })
    expect(a.availability()).toEqual({ enabled: false, code: 'source_not_configured' })
    const err = await a
      .fetch(
        { source: 'google_places', ref: 'ChIJfictionalPlaceId0001' },
        { http: testHttp(fakeFetch(() => json({}))), now },
      )
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CrawlError)
    expect((err as CrawlError).code).toBe('source_not_configured')
  })

  test('discover searches each keyword in the cell, follows pages, keeps valid unique ids', async () => {
    const pages = fixtureJson<{ pages: unknown[] }>('places-search.json').pages
    const f = fakeFetch((_url, init) => {
      const body = JSON.parse(String(init!.body)) as { pageToken?: string }
      return json(body.pageToken ? pages[1] : pages[0])
    })
    const cell = gridCells(area)[0]!
    const res = await googlePlacesAdapter({ apiKey: key }).discover({
      http: testHttp(f),
      area,
      cell,
      ...unitless,
      keywords: ['football pitch'],
      now,
    })
    expect(res.refs.map((r) => r.ref)).toEqual([
      'ChIJfictionalPlaceId0001',
      'ChIJfictionalPlaceId0002',
      'ChIJfictionalPlaceId0003',
    ])
    expect(f.calls).toHaveLength(2)
    const headers = f.calls[0]!.init!.headers as Record<string, string>
    expect(headers['x-goog-fieldmask']).toBe('places.id,nextPageToken')
    expect(headers['x-goog-api-key']).toBe(key)
    expect(f.calls[0]!.url).not.toContain(key) // never in the URL
    const body = JSON.parse(String(f.calls[0]!.init!.body))
    expect(body.locationRestriction.rectangle.low).toEqual({
      latitude: cell.bbox.south,
      longitude: cell.bbox.west,
    })
    expect(body).toMatchObject({
      languageCode: 'vi',
      regionCode: 'VN',
      textQuery: 'football pitch',
    })
  })

  test('fetch stores details without review authors, and maps them', async () => {
    const f = fakeFetch(() => json(fixtureJson('places-details.json')))
    const a = googlePlacesAdapter({ apiKey: key })
    const doc = await a.fetch(
      { source: 'google_places', ref: 'ChIJfictionalPlaceId0001' },
      { http: testHttp(f), now },
    )
    expect(f.calls[0]!.url).toBe(
      'https://places.googleapis.com/v1/places/ChIJfictionalPlaceId0001?languageCode=vi&regionCode=VN',
    )
    const text = new TextDecoder().decode(doc.bytes)
    expect(text).not.toMatch(/authorAttribution|Some Person|Great pitch/)

    const r = a.map(stored(doc))!
    expect(r.candidates).toHaveLength(1)
    const c = r.candidates[0]!
    expect(c.sourceRef).toBe('ChIJfictionalPlaceId0001')
    expect(byField(c, 'name')).toEqual(['Delta Pitch'])
    expect(byField(c, 'phone')).toEqual(['+84903123456'])
    expect(byField(c, 'location')).toEqual([{ lat: 10.7333, lng: 106.7111, accuracyM: null }])
    expect(byField(c, 'opening_hours')).toEqual([
      [
        { days: [1, 2, 3, 4, 5], open: '05:00', close: '23:00' },
        { days: [6], open: '05:00', close: '24:00' },
        { days: [0], open: '05:00', close: '23:30' },
      ],
    ])
    // Business status now, plus "open" from the recent review dated when it was written.
    const statuses = c.observations.filter((o) => o.field === 'status')
    expect(statuses.map((s) => [s.value, s.observedAt, s.extractorConfidence])).toEqual([
      ['open', '2026-12-03T08:00:00.000Z', 0.8],
      ['open', '2026-11-20T10:00:00.000Z', 0.5],
    ])
    expect(r.followUps).toEqual([
      {
        source: 'web_page',
        ref: 'https://delta-pitch.example/gia-san',
        url: 'https://delta-pitch.example/gia-san',
      },
    ])
  })

  test('rejects place ids that could change the request path', async () => {
    const f = fakeFetch(() => json({}))
    const err = await googlePlacesAdapter({ apiKey: key })
      .fetch({ source: 'google_places', ref: '../../v1/other' }, { http: testHttp(f), now })
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('invalid_ref')
    expect(f.calls).toHaveLength(0)
  })

  test('opening hours: 24/7 and overnight periods', () => {
    expect(placesOpeningHours([{ open: { day: 0, hour: 0, minute: 0 } }])).toEqual([
      { days: [0, 1, 2, 3, 4, 5, 6], open: '00:00', close: '24:00' },
    ])
    expect(placesOpeningHours([])).toBeNull()
  })
})

describe('web_page', () => {
  const opts = {
    respectRobots: true,
    robotsAgent: 'test-crawler',
    maxImagesPerPage: 2,
    maxImageBytes: 100_000,
  }
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

  test('discover returns the area seeds', async () => {
    const r = await webPageAdapter(opts).discover({
      http: testHttp(fakeFetch(() => html(''))),
      area,
      cell: null,
      ...unitless,
      keywords: [],
      now,
    })
    expect(r.refs).toEqual([
      { source: 'web_page', ref: 'https://epsilon.example/', url: 'https://epsilon.example/' },
    ])
  })

  test('fetches the page and its price-board images, with the stated publish date', async () => {
    const f = fakeFetch((url) => {
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
      if (url.endsWith('.jpg'))
        return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } })
      return html(fixture('web-page-prices.html'))
    })
    const doc = await webPageAdapter(opts).fetch(
      { source: 'web_page', ref: 'https://epsilon.example/' },
      { http: testHttp(f), now },
    )
    expect(doc.kind).toBe('html')
    expect(doc.publishedAt).toBe('2026-11-15T02:00:00.000Z')
    expect(doc.related?.map((r) => r.url)).toEqual([
      'https://epsilon.example/img/bang-gia-2026.jpg',
    ])
    expect(f.calls.map((c) => c.url)).not.toContain('https://epsilon.example/img/logo.png')
  })

  test('respects robots.txt unless configured not to', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nDisallow: /', { status: 200 })
        : html('<p>x</p>'),
    )
    const err = await webPageAdapter(opts)
      .fetch({ source: 'web_page', ref: 'https://epsilon.example/' }, { http: testHttp(f), now })
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('robots_disallowed')
    const doc = await webPageAdapter({ ...opts, respectRobots: false }).fetch(
      { source: 'web_page', ref: 'https://epsilon.example/' },
      { http: testHttp(f), now },
    )
    expect(doc.kind).toBe('html')
  })

  test('refuses content that is not a page', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt') ? new Response('', { status: 404 }) : json({}),
    )
    const err = await webPageAdapter(opts)
      .fetch({ source: 'web_page', ref: 'https://epsilon.example/' }, { http: testHttp(f), now })
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('unsupported_content_type')
  })

  test('has no deterministic mapping (the extractor reads pages)', () => {
    expect(
      webPageAdapter(opts).map(
        stored({
          source: 'web_page',
          sourceRef: 'x',
          url: null,
          kind: 'html',
          contentType: 'text/html',
          bytes: new Uint8Array(),
          httpStatus: 200,
          fetchedAt: now().toISOString(),
          publishedAt: null,
        }),
      ),
    ).toBeNull()
  })
})

describe('stubs', () => {
  test('directory_site is a stub; facebook_page and tiktok need the social browser', async () => {
    const all = buildSources({
      googlePlacesApiKey: undefined,
      webPage: { respectRobots: true, robotsAgent: 'x', maxImagesPerPage: 0, maxImageBytes: 1 },
    })
    expect(all.directory_site!.availability()).toEqual({
      enabled: false,
      code: 'source_not_implemented',
    })
    await expect(
      all.directory_site!.discover({
        http: testHttp(fakeFetch(() => html(''))),
        area,
        cell: null,
        ...unitless,
        keywords: [],
        now,
      }),
    ).rejects.toMatchObject({ code: 'source_not_implemented' })
    for (const kind of ['facebook_page', 'tiktok'] as const) {
      expect(all[kind].availability()).toEqual({ enabled: false, code: 'source_not_configured' })
      await expect(
        all[kind].fetch(
          { source: kind, ref: 'x:posts' },
          { http: testHttp(fakeFetch(() => html(''))), now },
        ),
      ).rejects.toMatchObject({ code: 'source_not_configured' })
    }
    expect(all.osm.availability()).toEqual({ enabled: true })
    expect(all.google_places.availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
  })
})
