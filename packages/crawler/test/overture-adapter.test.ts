import { describe, expect, test } from 'vitest'
import { venueCandidate } from '@scm/contract'
import { memoryItemLedger } from '../src/items'
import {
  mapOvertureDocument,
  OVERTURE_KIND,
  overtureAdapter,
  placesForArea,
} from '../src/overture/adapter'
import type { OverturePlace, OvertureProvider, PreparedPlaces } from '../src/overture/provider'
import { loadRegistryConfig } from '../src/registry'
import { fakeFetch, stored, testHttp } from './helpers'
import { testArea } from './osm-extract-helpers'
import { uuid } from './overture-helpers'

const row = loadRegistryConfig().sources.find((s) => s.id === 'overture')!
const on = { ...row, enabled: true }
const prov = testArea('prov', { south: 10, west: 106, north: 11, east: 107 })
const dist = testArea(
  'dist',
  { south: 10.7, west: 106.7, north: 10.8, east: 106.8 },
  { kind: 'district', province: 'prov' },
)

const place = (n: number, over: Partial<OverturePlace> = {}): OverturePlace => ({
  id: uuid(n),
  name: `Lotus Tennis Court ${n}`,
  sports: ['tennis'],
  reason: 'name_place',
  category: 'tennis_court',
  confidence: 0.8,
  lat: 10.75,
  lng: 106.75,
  address: '1 Lotus Street',
  addressDropped: null,
  phones: ['+84900000001'],
  website: null,
  socialPage: 'https://www.facebook.com/lotuscourts',
  sources: [{ dataset: 'meta', licence: 'CDLA-Permissive-2.0', recordId: 'm1' }],
  provinceId: 'prov',
  wardCode: '00001',
  ...over,
})

const prepared = (places: OverturePlace[], over: Partial<PreparedPlaces> = {}): PreparedPlaces => ({
  format: 'overture-places-v1',
  release: '2026-12-16.0',
  rules: 'r1',
  version: '2026-12-16T00:00:00.000Z',
  sourceUrl: 'https://stac.overturemaps.org/2026-12-16.0/places/place/collection.json',
  outlinesMd5: 'b'.repeat(32),
  read: { bytes: 1, rows: 1, groups: 1, files: 1 },
  places,
  dropped: {},
  droppedIds: {},
  downloaded: false,
  ...over,
})

const providerOf = (get: () => PreparedPlaces): OvertureProvider => ({
  prepare: async () => get(),
})

const ctx = (over: object = {}) => ({
  http: testHttp(fakeFetch(() => new Response('', { status: 500 }))),
  area: prov,
  cell: null,
  keywords: [],
  now: () => new Date('2026-12-31T00:00:00Z'),
  runId: 'run-1',
  ...over,
})

describe('the registry row', () => {
  test('is off and on probation until the owner decides', () => {
    expect(row).toMatchObject({
      adapter: 'overture',
      candidateSource: 'overture',
      robotsPolicy: 'dataset_download',
      trust: 'probation',
      enabled: false,
    })
    const ledger = memoryItemLedger()
    const provider = providerOf(() => prepared([]))
    expect(overtureAdapter(row, { provider, ledger }).availability()).toEqual({
      enabled: false,
      code: 'source_disabled',
    })
    expect(overtureAdapter(on, { provider: null, ledger }).availability()).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    expect(overtureAdapter(on, { provider, ledger }).availability()).toEqual({ enabled: true })
  })
})

describe('an area run', () => {
  test('one document with the area places, licences and attribution; candidates from it', async () => {
    const a = overtureAdapter(on, {
      provider: providerOf(() =>
        prepared([place(1), place(2, { provinceId: 'other' })], {
          dropped: { prov: { shop: 3 }, other: { shop: 9 } },
        }),
      ),
      ledger: memoryItemLedger(),
    })
    const r = await a.discover(ctx())
    expect(r.refs).toEqual([])
    expect(r.stats).toMatchObject({
      overture_places: 1,
      overture_sport_tennis: 1,
      overture_with_phone: 1,
      overture_from_meta: 1,
      overture_dropped_shop: 3,
    })
    const [doc] = r.documents!
    expect(doc).toMatchObject({
      source: 'overture',
      sourceRef: 'overture:prov',
      kind: OVERTURE_KIND,
    })
    expect(JSON.parse(new TextDecoder().decode(doc!.bytes))).toMatchObject({
      attribution: 'Overture Maps Foundation',
      licenceUrl: 'https://docs.overturemaps.org/attribution/',
      places: [{ sources: [{ dataset: 'meta', licence: 'CDLA-Permissive-2.0' }] }],
    })

    const mapped = a.map!(stored(doc!))!
    expect(mapped.skipped).toEqual([])
    const [c] = mapped.candidates
    expect(venueCandidate.parse(c)).toMatchObject({ source: 'overture', sourceRef: uuid(1) })
    const facts = c!.observations.map((o) => [o.field, o.value])
    expect(facts).toEqual([
      ['name', 'Lotus Tennis Court 1'],
      ['location', { lat: 10.75, lng: 106.75, accuracyM: 100 }],
      ['address', '1 Lotus Street'],
      ['phone', '+84900000001'],
      ['website', 'https://www.facebook.com/lotuscourts'],
      ['sport', { sport: 'tennis', attr: 'offered', value: true }],
    ])
    // What a source says is as old as its release, not as our download.
    expect(new Set(c!.observations.map((o) => o.observedAt))).toEqual(
      new Set(['2026-12-16T00:00:00.000Z']),
    )
  })

  test('football alone states no sport; with another one it does', async () => {
    const a = overtureAdapter(on, {
      provider: providerOf(() =>
        prepared([
          place(1, { sports: ['football'], website: 'https://lotus.example/' }),
          place(2, { sports: ['football', 'tennis'] }),
        ]),
      ),
      ledger: memoryItemLedger(),
    })
    const { documents } = await a.discover(ctx())
    const { candidates } = mapOvertureDocument(stored(documents![0]!))
    const of = (i: number, field: string) =>
      candidates[i]!.observations.filter((o) => o.field === field).map((o) => o.value)
    expect(of(0, 'sport')).toEqual([])
    expect(of(0, 'website')).toEqual(['https://lotus.example/'])
    expect(of(1, 'sport')).toHaveLength(2)
  })

  test('gone from the release is not seen; only less sure of it is still there', async () => {
    let now = prepared([place(1), place(2), place(3)])
    const a = overtureAdapter(on, { provider: providerOf(() => now), ledger: memoryItemLedger() })
    await a.discover(ctx())
    now = prepared([place(1)], {
      release: '2027-01-20.0',
      version: '2027-01-20T00:00:00.000Z',
      droppedIds: { prov: [uuid(2)] },
    })
    const r = await a.discover(ctx({ runId: 'run-2' }))
    const body = JSON.parse(new TextDecoder().decode(r.documents![0]!.bytes)) as {
      notSeen: string[]
    }
    expect(body.notSeen).toEqual([uuid(3)])
    expect(a.map!(stored(r.documents![0]!))!.skipped).toEqual(['not_seen'])

    // An older release after a newer one is refused.
    now = prepared([place(1)])
    await expect(a.discover(ctx({ runId: 'run-3' }))).rejects.toMatchObject({
      code: 'extract_outdated',
    })
  })

  test('a province goes by its outline, a district area by its own shape', () => {
    const inside = place(1)
    const boxOnly = place(2, { provinceId: 'neighbour' })
    const far = place(3, { lat: 10.2 })
    const ids = (area: typeof prov) => placesForArea([inside, boxOnly, far], area).map((p) => p.id)
    expect(ids(prov)).toEqual([uuid(1), uuid(3)])
    expect(ids(dist)).toEqual([uuid(1), uuid(2)])
  })

  test('nothing is fetched one by one, and a broken document maps to nothing', async () => {
    const a = overtureAdapter(on, {
      provider: providerOf(() => prepared([place(1)])),
      ledger: memoryItemLedger(),
    })
    await expect(
      a.fetch({ source: 'overture', ref: 'x', priority: 1 }, ctx()),
    ).rejects.toMatchObject({ code: 'not_supported' })
    const { documents } = await a.discover(ctx())
    const broken = stored({ ...documents![0]!, bytes: new TextEncoder().encode('{') })
    expect(mapOvertureDocument(broken)).toEqual({
      candidates: [],
      followUps: [],
      skipped: ['invalid_document'],
    })
  })
})
