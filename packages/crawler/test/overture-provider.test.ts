import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { loadOvertureConfig } from '../src/overture/classify'
import {
  overtureProvider,
  socialPageOf,
  type OvertureProviderConfig,
} from '../src/overture/provider'
import {
  CATALOG,
  COURT,
  META,
  overtureServer,
  placesFile,
  testBoundaries,
  uuid,
  vi,
  type TestPlace,
} from './overture-helpers'

const HANOI = { lat: 21.02, lng: 105.85 }
const DANANG = { lat: 16.05, lng: 108.2 }
const TENNIS = [...COURT, 'tennis_court']

const venue = (n: number, over: Partial<TestPlace> = {}): TestPlace => ({
  id: uuid(n),
  name: `Lotus Tennis Court ${n}`,
  hierarchy: TENNIS,
  ...HANOI,
  ...over,
})

/** Vietnam's part (three row groups, the last one abroad) and a part of the far side of the world. */
const parts = () => [
  {
    bbox: [100, 8, 110, 24],
    file: placesFile([
      [
        venue(1, {
          phones: ['0900 000 001', '+1 202 555 0100', '0900000001'],
          websites: ['https://listing.example/x', 'https://lotus.example/'],
          socials: ['https://www.facebook.com/lotuscourts/posts/1'],
          address: '1 Lotus \\n Street',
          locality: vi('H{e0} N{1ed9}i'),
          sources: [
            META,
            {
              property: '/properties/confidence',
              dataset: 'Overture',
              license: 'CDLA-Permissive-2.0',
            },
          ],
        }),
        venue(2, { confidence: 0.4 }),
        venue(3, { status: 'permanently_closed' }),
        venue(4, { sources: [{ dataset: 'other', license: 'ODbL-1.0' }] }),
        venue(5, { sources: [META, { dataset: 'mystery', license: null }] }),
        venue(6, { name: 'Lotus Tennis Shop' }),
        venue(7, { name: 'Lotus Bakery', hierarchy: ['food_and_drink', 'bakery'] }),
      ],
      [
        venue(8, DANANG),
        venue(9, { lat: 18, lng: 107 }),
        venue(10, { name: null }),
        venue(11, { ...DANANG, sources: [{ dataset: 'Foursquare', license: 'Apache-2.0' }] }),
      ],
      [venue(12, { lat: 23.5, lng: 101, country: 'CN' })],
    ]),
  },
  { bbox: [-10, 40, 0, 50], file: placesFile([[venue(13, { lat: 45, lng: -5 })]]) },
]

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'scm-overture-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

let clock = Date.parse('2026-12-31T00:00:00Z')
const make = (s: ReturnType<typeof overtureServer>, over: Partial<OvertureProviderConfig> = {}) =>
  overtureProvider({
    catalogUrl: CATALOG,
    cacheDir: dir,
    fetch: s.fetch,
    userAgent: 'test-crawler/1.0',
    boundaries: async () => testBoundaries,
    blockedHosts: ['listing.example'],
    now: () => new Date(clock),
    ...over,
  })

describe('reading a release', () => {
  test('keeps the venues inside a ward, with their licences, and counts the rest by reason', async () => {
    const s = overtureServer(parts())
    const r = await make(s).prepare()
    expect(r).toMatchObject({
      release: '2026-12-16.0',
      version: '2026-12-16T00:00:00.000Z',
      downloaded: true,
    })
    expect(r.places.map((p) => [p.id, p.provinceId, p.wardCode])).toEqual([
      [uuid(1), 'ha-noi', '00001'],
      [uuid(8), 'da-nang', '00002'],
      [uuid(11), 'da-nang', '00002'],
    ])
    expect(r.places[0]).toEqual({
      id: uuid(1),
      name: 'Lotus Tennis Court 1',
      sports: ['tennis'],
      reason: 'name_place',
      category: 'tennis_court',
      confidence: 0.9,
      ...HANOI,
      address: vi('1 Lotus Street, H{e0} N{1ed9}i'),
      addressDropped: null,
      phones: ['+84900000001'],
      website: 'https://lotus.example/',
      socialPage: 'https://www.facebook.com/lotuscourts',
      sources: [{ dataset: 'meta', licence: 'CDLA-Permissive-2.0', recordId: 'm1' }],
      provinceId: 'ha-noi',
      wardCode: '00001',
    })
    expect(r.dropped).toEqual({
      'ha-noi': { low_confidence: 1, closed: 1, licence: 2, shop: 1 },
      none: { no_ward: 1 },
    })
    // Ids only: what else a dropped record says is not kept.
    expect(r.droppedIds).toEqual({ 'ha-noi': [2, 3, 4, 5, 6].map(uuid) })
  })

  test('reads by byte range: not the other part, not the group abroad, never the e-mails', async () => {
    const s = overtureServer(parts())
    const r = await make(s).prepare()
    expect(s.partCalls(1)).toBe(0)
    expect(r.read).toMatchObject({ files: 1, groups: 2, rows: 11 })
    expect(JSON.stringify(r)).not.toContain('example.test')
    for (const c of s.fetch.calls) {
      expect(new Headers(c.init?.headers).get('user-agent')).toBe('test-crawler/1.0')
    }
  })

  test('texts about people are nowhere: not in the result, not in the cached file', async () => {
    const coach = 'HLV Sen Lotus 0900 000 009 teaches here'
    const file = placesFile([
      [
        // A person's advert: no address, and the number of the record is that person's.
        venue(1, { address: coach, phones: ['0900000009'] }),
        // The same in another part of the address.
        venue(2, { address: '2 Lotus Street', locality: 'Zalo 0900 000 009' }),
        // A number alone does not make the venue's own number somebody else's.
        venue(3, { address: '3 Lotus Street 0900 000 009', phones: ['0900000003'] }),
        venue(4, { name: 'Lotus Tennis Court - 0900 000 009' }),
        venue(5, { name: 'Lotus Tennis Court HLV Sen' }),
        venue(6, { address: vi('6 Lotus Street ( map tr{ea}n b{1ecb} sai )') }),
        venue(7, {
          websites: ['https://lotus.example/?tel=0900000009'],
          socials: ['https://www.facebook.com/hlv.sen'],
          sources: [{ ...META, record_id: 'call 0900 000 009' }],
        }),
        // The same coach's number on a court whose own texts are clean.
        venue(8, { phones: ['0900000009', '0900000008'] }),
      ],
    ])
    const r = await make(overtureServer([{ bbox: [100, 8, 110, 24], file }])).prepare()
    expect(r.places.map((p) => [p.id, p.address, p.addressDropped, p.phones])).toEqual([
      [uuid(1), null, 'phone', []],
      [uuid(2), null, 'phone', []],
      [uuid(3), null, 'phone', ['+84900000003']],
      [uuid(7), null, null, []],
      [uuid(8), null, null, ['+84900000008']],
    ])
    expect(r.places[3]).toMatchObject({ website: null, socialPage: null })
    expect(r.places[3]!.sources[0]!.recordId).toBeNull()
    expect(r.dropped).toEqual({ 'ha-noi': { contact_in_name: 2, pin_wrong: 1 } })
    const stored =
      JSON.stringify(r) + (await readFile(join(dir, 'places-2026-12-16.0.json'), 'utf8'))
    expect(stored).not.toMatch(/0?900 ?000 ?009|Sen|HLV|hlv/)
  })

  test('a second record of a venue is counted, not kept, and still in the release', async () => {
    const same = { name: 'Lotus Tennis Court', address: '1 Lotus Street' }
    const file = placesFile([[venue(1, same), venue(2, { ...same, lat: 21.08 })]])
    const r = await make(overtureServer([{ bbox: [100, 8, 110, 24], file }])).prepare()
    expect(r.places.map((p) => p.id)).toEqual([uuid(1)])
    expect(r.dropped).toEqual({ 'ha-noi': { duplicate: 1 } })
    expect(r.droppedIds).toEqual({ 'ha-noi': [uuid(2)] })
  })

  test('a release is read once; a new one replaces its file', async () => {
    const s = overtureServer(parts())
    await make(s).prepare()
    const before = s.dataCalls()
    // Another process, the same day: neither the catalog nor the bucket is asked.
    const asked = s.fetch.calls.length
    expect(await make(s).prepare()).toMatchObject({ downloaded: false, release: '2026-12-16.0' })
    expect(s.fetch.calls).toHaveLength(asked)

    clock += 26 * 3_600_000
    expect((await make(s).prepare()).downloaded).toBe(false)
    expect(s.dataCalls()).toBe(before)

    clock += 26 * 3_600_000
    s.state.latest = '2027-01-20.0'
    expect(await make(s).prepare()).toMatchObject({ downloaded: true, release: '2027-01-20.0' })
    expect((await readdir(dir)).sort()).toEqual(['places-2027-01-20.0.json', 'release.json'])

    // The catalog never takes us back to an older release.
    clock += 26 * 3_600_000
    s.state.latest = '2026-12-16.0'
    expect(await make(s).prepare()).toMatchObject({ downloaded: false, release: '2027-01-20.0' })
  })

  test('other rules read the release again', async () => {
    const s = overtureServer(parts())
    await make(s).prepare()
    const strict = { ...loadOvertureConfig(), minConfidence: 0.95 }
    const r = await make(s, { config: strict }).prepare()
    expect(r.downloaded).toBe(true)
    expect(r.places).toEqual([])
  })
})

describe('limits and failures', () => {
  test('without ward outlines nothing is read: the province never comes from a box', async () => {
    const s = overtureServer(parts())
    await expect(make(s, { boundaries: async () => null }).prepare()).rejects.toMatchObject({
      code: 'outlines_missing',
      retryable: false,
    })
    expect(s.dataCalls()).toBe(0)
  })

  test('stops at the byte limit, the group size limit and the deadline', async () => {
    const s = overtureServer(parts())
    await expect(make(s, { limits: { maxBytes: 100 } }).prepare()).rejects.toMatchObject({
      code: 'too_large',
    })
    await expect(make(s, { limits: { maxGroupRows: 3 } }).prepare()).rejects.toMatchObject({
      code: 'too_large',
    })
    const slow: OvertureProviderConfig['fetch'] = (_url, init) =>
      new Promise((_, fail) => {
        init!.signal!.addEventListener('abort', () => fail(new Error('aborted')))
      })
    await expect(
      make(s, { fetch: slow, limits: { timeoutMs: 20 }, minCheckHours: 0.0001 }).prepare(),
    ).rejects.toMatchObject({ code: 'timeout', retryable: true })
    // Nothing half-read is left behind.
    expect((await readdir(dir)).filter((f) => f.startsWith('places-'))).toEqual([])
  })

  test('a passing server error is tried again; a whole file in answer to a range is refused', async () => {
    const s = overtureServer(parts())
    s.state.failures.push(new Response('', { status: 503 }))
    expect((await make(s).prepare()).places).toHaveLength(3)

    const whole = overtureServer(parts())
    whole.state.dataStatus = 200
    await expect(make(whole, { cacheDir: join(dir, 'b') }).prepare()).rejects.toMatchObject({
      code: 'upstream_invalid',
    })
  })

  test('only the catalog and the public bucket are asked, whatever the catalog links to', async () => {
    const s = overtureServer(parts())
    s.state.hrefOf = (r) =>
      `https://elsewhere.example/release/${r}/theme=places/type=place/part-0.parquet`
    await expect(make(s).prepare()).rejects.toMatchObject({ code: 'upstream_invalid' })
    s.state.latest = '../../evil'
    await expect(make(s, { cacheDir: join(dir, 'c') }).prepare()).rejects.toMatchObject({
      code: 'upstream_invalid',
    })
    expect(s.fetch.calls.some((c) => c.url.includes('elsewhere'))).toBe(false)
  })
})

test('a social page is a page: never a person, a group, a post or another site', () => {
  expect(socialPageOf('https://m.facebook.com/lotus.courts/photos?x=1')).toBe(
    'https://www.facebook.com/lotus.courts',
  )
  expect(socialPageOf('https://www.facebook.com/100000000000001')).toBe(
    'https://www.facebook.com/100000000000001',
  )
  for (const other of [
    'https://www.facebook.com/profile.php?id=1',
    'https://www.facebook.com/people/Some-One/1',
    'https://www.facebook.com/groups/lotus',
    'https://www.facebook.com/pages/Lotus/1',
    'https://notfacebook.com/lotus',
    'https://www.instagram.com/lotus',
    'javascript:alert(1)',
    'nonsense',
  ]) {
    expect(socialPageOf(other)).toBeNull()
  }
})
