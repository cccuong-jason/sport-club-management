import { describe, expect, test } from 'vitest'
import { loadRegistryConfig, type SourceDefinition } from '../src/registry'
import { memoryItemLedger } from '../src/items'
import {
  areaDocument,
  generatedLabel,
  mapExtractDocument,
  OSM_EXTRACT_EXTRACTOR,
  OSM_EXTRACT_KIND,
  osmExtractAdapter,
  OsmExtractSettings,
  type ExtractAreaDocument,
} from '../src/osm-extract/adapter'
import type { ExtractVenue } from '../src/osm-extract/cluster'
import type { ExtractProvider, PreparedExtract } from '../src/osm-extract/extract'
import type { DiscoverContext, RawDocument } from '../src/sources/types'
import { fakeFetch, stored, testHttp } from './helpers'
import { squareGeometry, testArea, venue } from './osm-extract-helpers'

const row = loadRegistryConfig().sources.find((s) => s.id === 'osm_extract')!
const def = (over: Partial<SourceDefinition> = {}) => ({ ...row, ...over }) as SourceDefinition

const province = testArea('prov', { south: 10, west: 106, north: 11, east: 107 })
const neighbour = testArea('next', { south: 11, west: 106, north: 12, east: 107 })
const district = testArea(
  'dist',
  { south: 10.7, west: 106.7, north: 10.8, east: 106.8 },
  { kind: 'district', province: 'prov' },
)
const areas = [province, neighbour, district]

const V1 = '2026-12-07T21:21:35.000Z'
const V2 = '2026-12-14T21:00:00.000Z'

function prepared(venues: ExtractVenue[], version = V1): PreparedExtract {
  return {
    version,
    md5: 'a'.repeat(32),
    sourceUrl: 'https://download.example.org/vn-261207.osm.pbf',
    bytes: 1234,
    downloadedAt: '2026-12-08T00:00:00.000Z',
    downloaded: false,
    header: {
      replicationTimestamp: version,
      sequence: 4993,
      bbox: null,
      writingProgram: 'osmium',
    },
    parse: { passes: 3, nodes: 1, ways: 1, relations: 0, missingGeometry: 0 },
    cluster: {
      pitches: 1,
      centres: 0,
      footballCentres: 0,
      pitchesInCentres: 0,
      venues: venues.length,
      unnamedVenues: 0,
    },
    venues,
  }
}

function fakeProvider(p: () => PreparedExtract): ExtractProvider & { calls: number } {
  const out = {
    calls: 0,
    async prepare() {
      out.calls++
      return p()
    },
  }
  return out
}

const NOW = new Date('2026-12-09T00:00:00Z')
function ctx(over: Partial<DiscoverContext> = {}): DiscoverContext {
  return {
    http: testHttp(fakeFetch(() => new Response('unused', { status: 500 }))),
    area: province,
    cell: null,
    keywords: [],
    now: () => NOW,
    runId: '01900000-0000-7000-8000-000000000001',
    ...over,
  }
}

const inDistrict = venue('way/1', {
  name: 'Alpha',
  centre: 'way/9',
  members: ['way/1', 'way/2', 'way/3'],
  pitchTypes: ['5', '7'],
  geometry: squareGeometry(10.75, 106.75, 120),
  tags: {
    leisure: 'sports_centre',
    name: 'Alpha',
    phone: '0901 234 567',
    website: 'https://alpha.example.vn',
    lit: 'yes',
    surface: 'artificial_turf',
    'addr:street': 'Street 1',
    'addr:city': 'City',
    opening_hours: 'Mo-Su 06:00-22:00',
  },
})
const elsewhere = venue('node/5', {
  name: 'Beta',
  geometry: squareGeometry(10.2, 106.2, 0),
  tags: { leisure: 'pitch', sport: 'futsal', operator: 'Beta Co' },
})
const unnamed = venue('way/7', {
  name: null,
  members: ['way/7', 'way/8'],
  geometry: squareGeometry(10.3, 106.3, 40),
  tags: { leisure: 'pitch' },
})
const closed = venue('way/20', {
  name: 'Gamma',
  disused: true,
  geometry: squareGeometry(10.4, 106.4, 30),
  tags: { leisure: 'pitch', name: 'Gamma', disused: 'yes' },
})
const north = venue('way/30', { geometry: squareGeometry(11.5, 106.5, 30) })

describe('settings', () => {
  test('ODbL by default; the registry row carries the attribution', () => {
    expect(OsmExtractSettings.parse({})).toEqual({
      licence: 'ODbL-1.0',
      attribution: expect.stringContaining('OpenStreetMap contributors'),
      licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      minCheckHours: 20,
      joinDistanceM: 30,
    })
    expect(row).toMatchObject({ adapter: 'osm_extract', robotsPolicy: 'dataset_download' })
    expect(OsmExtractSettings.parse(row.settings).licence).toBe('ODbL-1.0')
  })
})

describe('osmExtractAdapter', () => {
  test('availability: disabled, not configured, ready', () => {
    const ledger = memoryItemLedger()
    const provider = fakeProvider(() => prepared([]))
    expect(
      osmExtractAdapter(def({ enabled: false }), { provider, ledger, areas }).availability(),
    ).toEqual({ enabled: false, code: 'source_disabled' })
    expect(osmExtractAdapter(def(), { provider: null, ledger, areas }).availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    const a = osmExtractAdapter(def(), { provider, ledger, areas })
    expect(a.availability()).toEqual({ enabled: true })
    expect(a).toMatchObject({ id: 'osm_extract', kind: 'osm', granularity: 'area' })
  })

  test('discover without a provider, and fetch, refuse', async () => {
    const a = osmExtractAdapter(def(), { provider: null, ledger: memoryItemLedger(), areas })
    await expect(a.discover(ctx())).rejects.toMatchObject({ code: 'source_not_configured' })
    await expect(
      a.fetch({ source: 'osm_extract', ref: 'x', priority: 1 }, ctx()),
    ).rejects.toMatchObject({ code: 'not_supported', retryable: false })
  })

  test('discover: one document with the area venues, the diff, and stats', async () => {
    const ledger = memoryItemLedger()
    const provider = fakeProvider(() => prepared([inDistrict, elsewhere, unnamed, closed, north]))
    const a = osmExtractAdapter(def(), { provider, ledger, areas })
    const r = await a.discover(ctx())
    expect(r.refs).toEqual([])
    expect(r.stats).toEqual({
      osm_venues: 4,
      osm_named_venues: 3,
      osm_court_venues: 0,
      osm_generated_names: 1,
      osm_generated_near_street: 0,
      osm_generated_near_landmark: 0,
      osm_generated_in_locality: 1,
      osm_pitches: 7,
      osm_first_seen: 4,
      osm_seen_again: 0,
    })
    const doc = r.documents[0]!
    expect(doc).toMatchObject({
      source: 'osm',
      sourceRef: 'osm_extract:prov',
      url: 'https://download.example.org/vn-261207.osm.pbf',
      kind: OSM_EXTRACT_KIND,
      contentType: 'application/json',
      httpStatus: null,
      fetchedAt: NOW.toISOString(),
      publishedAt: V1,
    })
    const body = JSON.parse(new TextDecoder().decode(doc.bytes)) as ExtractAreaDocument
    expect(body).toMatchObject({
      format: 'osm-extract-area-v1',
      sourceId: 'osm_extract',
      areaId: 'prov',
      licence: 'ODbL-1.0',
      licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      extract: {
        version: V1,
        md5: 'a'.repeat(32),
        sequence: 4993,
        writingProgram: 'osmium',
      },
      notSeen: [],
      firstSeen: 4,
      seenAgain: 0,
    })
    expect(body.attribution).toContain('OpenStreetMap contributors')
    expect(body.venues.map((v) => v.ref)).toEqual(['way/1', 'node/5', 'way/7', 'way/20'])
    // A real run commits the ledger.
    expect(ledger.events.filter((e) => e.event === 'first_seen')).toHaveLength(4)
    expect(ledger.events[0]!.runId).toBe('01900000-0000-7000-8000-000000000001')
  })

  test('a district run takes its box only', async () => {
    const provider = fakeProvider(() => prepared([inDistrict, elsewhere]))
    const a = osmExtractAdapter(def(), { provider, ledger: memoryItemLedger(), areas })
    const r = await a.discover(ctx({ area: district }))
    expect(r.stats).toMatchObject({ osm_venues: 1 })
  })

  test('the next extract: vanished venues are listed as not seen, returning ones counted', async () => {
    const ledger = memoryItemLedger()
    let list = [inDistrict, elsewhere, closed]
    let version = V1
    const a = osmExtractAdapter(def(), {
      provider: fakeProvider(() => prepared(list, version)),
      ledger,
      areas,
    })
    await a.discover(ctx())
    list = [inDistrict]
    version = V2
    const r2 = await a.discover(ctx())
    const body = JSON.parse(new TextDecoder().decode(r2.documents[0]!.bytes)) as ExtractAreaDocument
    expect(body.notSeen).toEqual(['node/5', 'way/20'])
    list = [inDistrict, elsewhere]
    const r3 = await a.discover(ctx({ runId: undefined }))
    expect(r3.stats).toMatchObject({ osm_seen_again: 1, osm_first_seen: 0 })
    expect(ledger.events.at(-1)).toMatchObject({
      ref: 'node/5',
      event: 'seen_again',
      runId: 'unknown',
    })
  })

  test('a dry run reads the ledger but does not write it', async () => {
    const ledger = memoryItemLedger()
    const a = osmExtractAdapter(def(), {
      provider: fakeProvider(() => prepared([inDistrict])),
      ledger,
      areas,
    })
    const r = await a.discover(ctx({ dryRun: true }))
    expect(r.stats).toMatchObject({ osm_first_seen: 1 })
    expect(ledger.events).toEqual([])
    expect(ledger.items.size).toBe(0)
  })

  test('an older extract than the last run: extract_outdated, ledger unchanged', async () => {
    const ledger = memoryItemLedger()
    let version = V2
    const a = osmExtractAdapter(def(), {
      provider: fakeProvider(() => prepared([inDistrict], version)),
      ledger,
      areas,
    })
    await a.discover(ctx())
    version = V1
    await expect(a.discover(ctx())).rejects.toMatchObject({
      code: 'extract_outdated',
      retryable: false,
    })
    expect(ledger.events).toHaveLength(1)
  })

  test('map reads only its own documents', async () => {
    const a = osmExtractAdapter(def(), {
      provider: fakeProvider(() => prepared([inDistrict])),
      ledger: memoryItemLedger(),
      areas,
    })
    const r = await a.discover(ctx())
    expect(a.map(stored(r.documents[0]!))?.candidates).toHaveLength(1)
    const other: RawDocument = { ...r.documents[0]!, kind: 'html' }
    expect(a.map(stored(other))).toBeNull()
  })
})

describe('mapExtractDocument', () => {
  const docOf = (body: unknown): RawDocument => ({
    source: 'osm',
    sourceRef: 'osm_extract:prov',
    url: 'https://download.example.org/vn.osm.pbf',
    kind: OSM_EXTRACT_KIND,
    contentType: 'application/json',
    bytes: new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)),
    httpStatus: null,
    fetchedAt: NOW.toISOString(),
    publishedAt: V1,
  })
  const bodyOf = (venues: ExtractVenue[], notSeen: string[] = []) =>
    areaDocument(def(), OsmExtractSettings.parse({}), prepared(venues), province, venues, {
      notSeen,
      firstSeen: venues.length,
      seenAgain: 0,
    })

  test('named venues become candidates with the tag observations, dated by the extract', () => {
    const s = stored(docOf(bodyOf([inDistrict, elsewhere])))
    const r = mapExtractDocument(s)
    expect(r.followUps).toEqual([])
    expect(r.candidates.map((c) => c.sourceRef)).toEqual(['way/1', 'node/5'])
    const a = r.candidates[0]!
    const field = (f: string) => a.observations.filter((o) => o.field === f)
    expect(a.source).toBe('osm')
    for (const o of a.observations) {
      expect(o).toMatchObject({
        observedAt: V1,
        evidenceKey: s.meta.key,
        extractor: OSM_EXTRACT_EXTRACTOR,
      })
    }
    expect(field('name')[0]).toMatchObject({ value: 'Alpha', extractorConfidence: 0.9 })
    // Area-mapped: accuracy from the box, at least 15 m.
    expect(field('location')[0]!.value).toMatchObject({ lat: 10.75, lng: 106.75, accuracyM: 85 })
    expect(field('location')[0]!.extractorConfidence).toBe(0.85)
    expect(field('pitch_count')[0]!.value).toBe(3)
    expect(field('pitch_types')[0]!.value).toEqual(['5', '7'])
    for (const f of ['phone', 'website', 'lighting', 'surface', 'address', 'opening_hours']) {
      expect(field(f), f).toHaveLength(1)
    }
    const b = r.candidates[1]!
    // A point; named by its operator only (lower confidence).
    expect(b.observations.find((o) => o.field === 'name')).toMatchObject({
      value: 'Beta',
      extractorConfidence: 0.6,
    })
    expect(b.observations.find((o) => o.field === 'location')!.value).toMatchObject({
      accuracyM: 15,
    })
    // Centre venue: every member was merged into it; loose venue: all but one.
    expect(r.skipped.filter((x) => x === 'pitch_merged')).toHaveLength(3)
  })

  test('unnamed venues get a generated label; closed venues and not-seen refs are counted', () => {
    const r = mapExtractDocument(stored(docOf(bodyOf([unnamed, closed], ['way/40', 'way/41']))))
    expect(r.candidates.map((c) => c.sourceRef)).toEqual(['way/7', 'way/20'])
    const [label, named] = r.candidates
    // Nothing named around it and no address: the area names it.
    expect(label!.nameLabel).toEqual({ key: 'inLocality', params: { place: province.name } })
    expect(label!.observations.some((o) => o.field === 'name')).toBe(false)
    expect(label!.observations.map((o) => o.field)).toContain('location')
    expect(named!.nameLabel).toBeUndefined()
    expect(named!.observations.filter((o) => o.field === 'status').map((o) => o.value)).toEqual([
      'closed',
    ])
    expect(r.skipped.sort()).toEqual(['not_seen', 'not_seen', 'pitch_merged'])
  })

  test('an unnamed venue in a document written before labels existed is still skipped', () => {
    const body = bodyOf([unnamed])
    const old = { ...body, venues: body.venues.map(({ label: _l, ...v }) => v) }
    const r = mapExtractDocument(stored(docOf(old)))
    expect(r.candidates).toEqual([])
    expect(r.skipped.sort()).toEqual(['pitch_merged', 'unnamed'])
  })

  test('a venue without members gets no pitch count', () => {
    const v = venue('way/50', { centre: 'way/50', members: [], pitchTypes: [] })
    const r = mapExtractDocument(stored(docOf(bodyOf([v]))))
    expect(r.candidates[0]!.observations.map((o) => o.field).sort()).toEqual(['location', 'name'])
    expect(r.skipped).toEqual([])
  })

  test('invalid values are dropped and counted; an invalid name drops the candidate', () => {
    const badLocation = venue('way/60', {
      geometry: { ...squareGeometry(10.5, 106.5, 0), lat: 999 },
    })
    const badName = venue('way/61', { name: 'x'.repeat(5000) })
    const r = mapExtractDocument(stored(docOf(bodyOf([badLocation, badName]))))
    expect(r.candidates.map((c) => c.sourceRef)).toEqual(['way/60'])
    expect(r.skipped).toContain('invalid_observation')
    expect(r.skipped).toContain('invalid_candidate')
  })

  test('not a document of ours', () => {
    expect(mapExtractDocument(stored(docOf('{broken'))).skipped).toEqual(['invalid_document'])
    expect(mapExtractDocument(stored(docOf({ format: 'other', venues: [] }))).skipped).toEqual([
      'invalid_document',
    ])
    expect(mapExtractDocument(stored(docOf('null'))).skipped).toEqual(['invalid_document'])
    expect(
      mapExtractDocument(stored(docOf({ format: 'osm-extract-area-v1', venues: {} }))).skipped,
    ).toEqual(['invalid_document'])
    // An old document without notSeen.
    const { notSeen: _n, ...rest } = bodyOf([])
    expect(mapExtractDocument(stored(docOf(rest))).skipped).toEqual([])
  })
})

describe('generatedLabel (ADR 0040)', () => {
  const area = { name: 'Province' }
  const anchor = (kind: 'street' | 'landmark' | 'locality', name: string) => ({
    kind,
    ref: `node/${name.length}`,
    name,
    distanceM: 10,
  })
  const v = (over: Partial<ExtractVenue> = {}) => venue('way/1', { name: null, ...over })

  test('the nearest road first, then a landmark', () => {
    const anchors = {
      street: anchor('street', 'Lotus Street'),
      landmark: anchor('landmark', 'Old Pagoda'),
      locality: anchor('locality', 'River Village'),
    }
    expect(generatedLabel(v({ anchors }), area)).toEqual({
      key: 'nearStreet',
      params: { place: 'Lotus Street' },
    })
    expect(generatedLabel(v({ anchors: { ...anchors, street: null } }), area)).toEqual({
      key: 'nearLandmark',
      params: { place: 'Old Pagoda' },
    })
  })

  test('then the ward or district of its own address tags, before a nearby locality', () => {
    const anchors = { street: null, landmark: null, locality: anchor('locality', 'River Village') }
    const tags = {
      leisure: 'pitch',
      'addr:street': 'Some Road',
      'addr:subdistrict': 'Ward One',
      'addr:district': 'District Nine',
    }
    expect(generatedLabel(v({ anchors, tags }), area)).toMatchObject({ key: 'inLocality' })
    expect(generatedLabel(v({ anchors, tags }), area)!.params.place).not.toBe('River Village')
    expect(generatedLabel(v({ anchors, tags: { leisure: 'pitch' } }), area)).toEqual({
      key: 'inLocality',
      params: { place: 'River Village' },
    })
  })

  test('nothing named around and no address: the area; anchors absent count as none', () => {
    expect(generatedLabel(v({ anchors: null }), area)).toEqual({
      key: 'inLocality',
      params: { place: 'Province' },
    })
    expect(generatedLabel(v(), area)).toEqual({ key: 'inLocality', params: { place: 'Province' } })
  })

  test('an unusable place falls back to null (the venue is then skipped as unnamed)', () => {
    expect(generatedLabel(v({ anchors: null }), { name: ' ' })).toBeNull()
    expect(generatedLabel(v({ anchors: null }), { name: 'x'.repeat(201) })).toBeNull()
  })

  test("the area document records each unnamed venue's label; named venues get none", () => {
    const body = areaDocument(
      def(),
      OsmExtractSettings.parse({}),
      prepared([]),
      province,
      [unnamed, closed],
      { notSeen: [], firstSeen: 2, seenAgain: 0 },
    )
    expect(body.venues[0]!.label).toEqual({ key: 'inLocality', params: { place: 'prov' } })
    expect(body.venues[1]!.label).toBeUndefined()
  })
})
