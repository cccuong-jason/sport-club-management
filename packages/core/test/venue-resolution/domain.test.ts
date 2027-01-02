import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  blockPairs,
  canMerge,
  DEFAULT_MATCHER_CONFIG,
  foldMergeLog,
  geohashBounds,
  geohashEncode,
  geohashNeighbourhood,
  labelsToEvalPairs,
  logistic,
  mergedIntoMap,
  pairFeatures,
  prepareEntity,
  rootOf,
  scorePair,
  snapshotEntity,
  streetKeyOf,
  wardKeyOf,
  type MatchEntity,
  type MergeLogEvent,
} from '../../src/venue-resolution/domain'

const D = String.fromCodePoint(0x111) // d with stroke
const a_grave = String.fromCodePoint(0xe0)

const entity = (over: Partial<MatchEntity> & { id: string }): MatchEntity => ({
  names: ['Hoa Mai'],
  phones: [],
  location: null,
  pitchTypes: [],
  addresses: [],
  websites: [],
  sourceFamilies: [],
  ...over,
})
const BASE = { lat: 10.8, lng: 106.7 }
const north = (m: number) => ({ lat: BASE.lat + m / 111_195, lng: BASE.lng, accuracyM: null })
const feat = (a: Partial<MatchEntity>, b: Partial<MatchEntity>) =>
  pairFeatures(prepareEntity(entity({ id: 'a', ...a })), prepareEntity(entity({ id: 'b', ...b })))

describe('geohash', () => {
  test('known values', () => {
    expect(geohashEncode(57.64911, 10.40744, 11)).toBe('u4pruydqqvj')
    expect(geohashEncode(10.8, 106.7, 6)).toBe('w3gvkn')
    expect(geohashEncode(-25.382708, -49.265506, 9)).toBe('6gkzwgjzn')
  })
  test('a point lies inside its cell; bounds reject bad input', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -89.9, max: 89.9, noNaN: true }),
        fc.double({ min: -179.9, max: 179.9, noNaN: true }),
        fc.integer({ min: 1, max: 9 }),
        (lat, lng, p) => {
          const [s, w, n, e] = geohashBounds(geohashEncode(lat, lng, p))
          return lat >= s && lat <= n && lng >= w && lng <= e
        },
      ),
    )
    expect(() => geohashBounds('a!')).toThrow(/invalid character/)
  })
  test('neighbourhood: nine distinct cells around the centre, wrapping at the date line', () => {
    const n = geohashNeighbourhood('w3gvk1')
    expect(n).toHaveLength(9)
    expect(n).toContain('w3gvk1')
    expect(new Set(n.map((h) => h.length))).toEqual(new Set([6]))
    const edge = geohashNeighbourhood(geohashEncode(0, 179.99, 4))
    expect(edge.some((h) => geohashBounds(h)[1] < 0)).toBe(true)
    expect(geohashNeighbourhood(geohashEncode(89.99, 0, 2)).length).toBeLessThan(9)
  })
  test('points 500 m apart always share a precision-6 neighbourhood', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 8.5, max: 23, noNaN: true }),
        fc.double({ min: 102, max: 109.5, noNaN: true }),
        fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
        (lat, lng, bearing) => {
          const m = 500
          const lat2 = lat + (m * Math.cos(bearing)) / 111_195
          const lng2 = lng + (m * Math.sin(bearing)) / (111_195 * Math.cos((lat * Math.PI) / 180))
          return geohashNeighbourhood(geohashEncode(lat, lng, 6)).includes(
            geohashEncode(lat2, lng2, 6),
          )
        },
      ),
    )
  })
})

describe('wardKeyOf', () => {
  test.each([
    ['12 Nguyen Van Linh, P. Tan Phong, Q.7, TP.HCM', 'tan phong'],
    ['12 Nguyen Van Linh, Phuong Tan Phong, Thanh pho Ho Chi Minh', 'tan phong'],
    ['Xa lo Ha Noi, P. Hiep Phu', 'hiep phu'],
    ['Xa Binh Hung, Huyen Binh Chanh', 'binh hung'],
    ['P.12, Q. Go Vap', 'go vap/12'],
    ['P12, Quan 10', '10/12'],
    ['Phuong 12, TP.HCM', null],
    ['12 Le Loi', null],
    ['', null],
    [`${D}${a_grave}`, null],
  ])('%s -> %s', (address, ward) => {
    expect(wardKeyOf(address)).toBe(ward)
  })
  test('accents and case do not matter', () => {
    expect(
      wardKeyOf(`Ph${String.fromCodePoint(0x1b0, 0x1edd)}ng T${String.fromCodePoint(0xe2)}n Phong`),
    ).toBe('tan phong')
  })
})

describe('prepareEntity and pairFeatures', () => {
  test('generic-only names, numbers, own domains and directory families', () => {
    const e = prepareEntity(
      entity({
        id: 'x',
        names: ['San bong mini', 'San bong Hoa Mai 2', 'Hoa Mai 2'],
        phones: ['090 123 4567', 'not a phone'],
        websites: ['https://www.hoamai.vn/', 'https://facebook.com/hoamai', 'zalo.me/0901'],
        sourceFamilies: ['directory_site:thegioithethao.vn', 'web_page:toplist.vn', 'osm:node/1'],
      }),
    )
    expect(e.nameKeys).toEqual(['hoa mai 2'])
    expect(e.nameNumbers).toEqual(['2'])
    expect(e.genericOnly).toBe(false)
    expect([...e.phones]).toEqual(['+84901234567'])
    expect([...e.ownDomains]).toEqual(['hoamai.vn'])
    expect([...e.listingFamilies]).toEqual(['directory_site:thegioithethao.vn'])
    expect(prepareEntity(entity({ id: 'g', names: ['San bong'] })).genericOnly).toBe(true)
    expect(prepareEntity(entity({ id: 'n', names: [] })).genericOnly).toBe(false)
  })

  test('symmetric for every pair', () => {
    const names = fc.constantFrom('Hoa Mai', 'Hoa Mai 2', 'San bong', 'Phuong Nam', 'Hoa Lan')
    const arb = fc.record({
      names: fc.array(names, { minLength: 1, maxLength: 2 }),
      phones: fc.subarray(['0901234567', '0911111111']),
      location: fc.option(
        fc.record({
          lat: fc.double({ min: 10.79, max: 10.81, noNaN: true }),
          lng: fc.double({ min: 106.69, max: 106.71, noNaN: true }),
          accuracyM: fc.constantFrom(null, 15, 900),
        }),
        { nil: null },
      ),
      pitchTypes: fc.subarray(['5', '7', '11']),
      websites: fc.subarray(['hoamai.vn', 'facebook.com/x']),
      addresses: fc.subarray(['P. Tan Phong', 'P. Tan Hung']),
    })
    fc.assert(
      fc.property(arb, arb, (x, y) => {
        const ab = feat(x, y)
        const ba = feat(y, x)
        expect(ba).toEqual(ab)
        const s = scorePair(ab)
        expect(s.probability).toBeGreaterThanOrEqual(0)
        expect(s.probability).toBeLessThanOrEqual(1)
        expect(Object.values(s.contributions).reduce((p, q) => p + q, 0)).toBeCloseTo(s.score, 2)
      }),
    )
  })

  test('distance, effective distance and precision', () => {
    const f = feat(
      { location: north(0) },
      { location: { ...north(500), accuracyM: 300, method: 'geocode', level: 'ward' } },
    )
    expect(f.distanceM).toBeCloseTo(500, 0)
    expect(f.effectiveDistanceM).toBeCloseTo(200, 0)
    expect(f.precisePins).toBe(false)
    expect(feat({ location: north(0) }, { location: north(10) }).precisePins).toBe(true)
    expect(feat({ location: null }, { location: north(10) })).toMatchObject({
      distanceM: null,
      effectiveDistanceM: null,
      precisePins: false,
    })
  })

  test('names: similarity, containment, numbers, generic', () => {
    expect(feat({ names: ['San bong Hoa Mai'] }, { names: ['HOA MAI FOOTBALL'] })).toMatchObject({
      nameSimilarity: 1,
      genericName: false,
      numberConflict: false,
    })
    expect(feat({ names: ['Hoa Mai'] }, { names: ['Hoa Mai Xanh'] }).nameContained).toBe(true)
    expect(feat({ names: ['Hoa Mai 1'] }, { names: ['Hoa Mai 2'] }).numberConflict).toBe(true)
    expect(feat({ names: ['Hoa Mai'] }, { names: ['Hoa Mai 2'] }).numberConflict).toBe(true)
    expect(feat({ names: ['Hoa Mai 2', 'Hoa Mai'] }, { names: ['Hoa Mai 2'] }).numberConflict).toBe(
      false,
    )
    expect(feat({ names: ['San bong'] }, { names: ['Hoa Mai'] }).genericName).toBe(true)
  })

  test('phones, websites, pitch types, wards, source families', () => {
    expect(feat({ phones: ['0901234567'] }, { phones: ['+84 90 123 4567'] })).toMatchObject({
      sharedPhone: true,
      phonesDiffer: false,
    })
    expect(feat({ phones: ['0901234567'] }, { phones: ['0911111111'] }).phonesDiffer).toBe(true)
    expect(feat({ phones: ['0901234567'] }, { phones: [] }).phonesDiffer).toBe(false)
    expect(
      feat({ websites: ['hoamai.vn/a'] }, { websites: ['https://hoamai.vn/b'] }).sharedWebsite,
    ).toBe(true)
    expect(feat({ websites: ['facebook.com/a'] }, { websites: ['facebook.com/b'] })).toMatchObject({
      sharedWebsite: false,
      websitesDiffer: false,
    })
    expect(feat({ websites: ['a.vn'] }, { websites: ['b.vn'] }).websitesDiffer).toBe(true)
    expect(feat({ pitchTypes: ['5'] }, { pitchTypes: ['7'] }).pitchTypeOverlap).toBe(0)
    expect(feat({ pitchTypes: ['5', '7'] }, { pitchTypes: ['7'] }).pitchTypeOverlap).toBe(0.5)
    expect(feat({ pitchTypes: [] }, { pitchTypes: ['7'] }).pitchTypeOverlap).toBeNull()
    expect(feat({ addresses: ['P. Tan Phong'] }, { addresses: ['Phuong Tan Phong'] }).ward).toBe(
      'same',
    )
    expect(feat({ addresses: ['P. Tan Phong'] }, { addresses: ['P. Tan Hung'] }).ward).toBe(
      'different',
    )
    expect(feat({ addresses: ['P. Tan Phong'] }, { addresses: [] }).ward).toBe('unknown')
    expect(
      feat({ sourceFamilies: ['directory_site:x.vn'] }, { sourceFamilies: ['directory_site:x.vn'] })
        .sameSourceFamily,
    ).toBe(true)
  })
})

describe('scorePair', () => {
  test('a clear duplicate auto-merges; the explanation sums to the score', () => {
    const s = scorePair(
      feat(
        { names: ['San bong Hoa Mai'], phones: ['0901234567'], location: north(0) },
        { names: ['Hoa Mai Arena'], phones: ['0901234567'], location: north(25) },
      ),
    )
    expect(s.band).toBe('auto_merge')
    expect(s.vetoes).toEqual([])
    expect(s.contributions).toMatchObject({
      bias: -4,
      name: 5.2,
      nameExact: 1,
      phone: 4.5,
      distance: 3,
    })
    expect(s.probability).toBeCloseTo(logistic(s.score), 3)
  })

  test.each([
    ['number_conflict', { names: ['Hoa Mai 1'] }, { names: ['Hoa Mai 2'] }],
    ['far_apart', { location: north(0) }, { location: north(600) }],
    ['no_identity', { names: ['Hoa Mai'], phones: [] }, { names: ['Phuong Nam'], phones: [] }],
    ['generic_name', { names: ['San bong'], phones: [] }, { names: ['San bong mini'], phones: [] }],
  ] as const)('veto %s keeps a pair out of auto-merge', (veto, a, b) => {
    const base = { phones: ['0901234567'], location: north(0), pitchTypes: ['5'] }
    const s = scorePair(feat({ ...base, ...a }, { ...base, location: north(10), ...b }), {
      ...DEFAULT_MATCHER_CONFIG,
      bands: { ...DEFAULT_MATCHER_CONFIG.bands, autoMerge: -100 },
    })
    expect(s.vetoes).toContain(veto)
    expect(s.band).toBe('review')
  })

  test('a coarse pin within reach counts for a strong distinctive name only (ADR 0048)', () => {
    const coarse = {
      ...north(5000),
      accuracyM: 1000,
      method: 'geocode' as const,
      level: 'ward' as const,
    }
    const far = scorePair(feat({ location: north(0) }, { location: coarse }))
    expect(far.contributions.distance).toBe(-6)
    const nearPin = { ...coarse, ...north(200), accuracyM: 1000 }
    // Equal names: the same neighbourhood is evidence.
    expect(
      scorePair(feat({ location: north(0) }, { location: nearPin })).contributions.distance,
    ).toBe(1.5)
    // A weak name, a generic one, or numbers apart: never for.
    for (const names of [['Hoa Mai'], ['San bong mini'], ['Hoa Mai 2']]) {
      const s = scorePair(
        feat(
          { location: north(0), names: names[0] === 'Hoa Mai' ? ['Hoang Long'] : ['Hoa Mai 1'] },
          { location: nearPin, names },
        ),
      )
      expect(s.contributions.distance ?? 0).toBeLessThanOrEqual(0)
    }
    // A shared number is enough on its own.
    const phone = scorePair(
      feat(
        { location: north(0), names: ['Hoang Long'], phones: ['0901234567'] },
        { location: nearPin, phones: ['0901234567'] },
      ),
    )
    expect(phone.contributions.distance).toBe(1.5)
  })

  test('pitch counts of 2 or more agree or disagree; a count of 1 says nothing', () => {
    expect(feat({ pitchCounts: [3] }, { pitchCounts: [3, 1] }).pitchCount).toBe('same')
    expect(feat({ pitchCounts: [3] }, { pitchCounts: [5] }).pitchCount).toBe('different')
    // One apart is a counting difference (15 pitches listed, 14 mapped).
    expect(feat({ pitchCounts: [15] }, { pitchCounts: [14] }).pitchCount).toBe('unknown')
    expect(feat({ pitchCounts: [3] }, { pitchCounts: [1] }).pitchCount).toBe('unknown')
    expect(feat({ pitchCounts: [3] }, {}).pitchCount).toBe('unknown')
    const same = scorePair(feat({ pitchCounts: [3] }, { pitchCounts: [3] }))
    const different = scorePair(feat({ pitchCounts: [3] }, { pitchCounts: [5] }))
    expect(same.contributions.pitchCount).toBe(1)
    expect(different.contributions.pitchCount).toBe(-1)
  })

  test('pitch sizes one class apart are an estimate, not evidence against', () => {
    const near = feat({ pitchTypes: ['5'] }, { pitchTypes: ['7'] })
    expect(near).toMatchObject({ pitchTypeOverlap: 0, pitchTypesAdjacent: true })
    expect(scorePair(near).contributions.pitchTypes).toBeUndefined()
    const far = feat({ pitchTypes: ['5'] }, { pitchTypes: ['11'] })
    expect(far.pitchTypesAdjacent).toBe(false)
    expect(scorePair(far).contributions.pitchTypes).toBe(-1.5)
    expect(feat({ pitchTypes: ['7', '11'] }, { pitchTypes: ['11'] }).pitchTypesAdjacent).toBe(false)
    expect(feat({ pitchTypes: ['other'] }, { pitchTypes: ['5'] }).pitchTypesAdjacent).toBe(false)
  })

  test('names alone never merge without two pins (no_geography)', () => {
    const named = scorePair(
      feat(
        { pitchCounts: [3], addresses: ['P. Tan Phong'] },
        { pitchCounts: [3], addresses: ['P. Tan Phong'] },
      ),
    )
    expect(named.score).toBeGreaterThanOrEqual(DEFAULT_MATCHER_CONFIG.bands.autoMerge)
    expect(named.vetoes).toContain('no_geography')
    expect(named.band).toBe('review')
    const withPins = scorePair(
      feat({ location: north(0), pitchCounts: [3] }, { location: north(20), pitchCounts: [3] }),
    )
    expect(withPins.vetoes).not.toContain('no_geography')
    const phone = scorePair(feat({ phones: ['0901234567'] }, { phones: ['0901234567'] }))
    expect(phone.vetoes).not.toContain('no_geography')
  })

  test('distance steps, pitch types, ward, website, family and phone terms', () => {
    const steps = [10, 50, 120, 300, 800, 2000, 9000].map(
      (m) =>
        scorePair(feat({ location: north(0) }, { location: north(m) })).contributions.distance ?? 0,
    )
    expect(steps).toEqual([3, 2, 1, 0, -2, -4, -9])
    const s = scorePair(
      feat(
        {
          pitchTypes: ['5'],
          addresses: ['P. Tan Phong'],
          websites: ['a.vn'],
          phones: ['0901234567'],
          sourceFamilies: ['directory_site:x'],
        },
        {
          pitchTypes: ['11'],
          addresses: ['P. Tan Hung'],
          websites: ['b.vn'],
          phones: ['0911111111'],
          sourceFamilies: ['directory_site:x'],
        },
      ),
    )
    expect(s.contributions).toMatchObject({
      pitchTypes: -1.5,
      ward: -2,
      website: -1,
      phone: -1.5,
      sameSourceFamily: -2,
    })
    const same = scorePair(
      feat(
        { pitchTypes: ['5'], addresses: ['P. Tan Phong'], websites: ['a.vn'] },
        { pitchTypes: ['5'], addresses: ['P. Tan Phong'], websites: ['a.vn/x'] },
      ),
    )
    expect(same.contributions).toMatchObject({ pitchTypes: 0.5, ward: 1, website: 3 })
    expect(
      scorePair(feat({ names: ['Hoa Mai'] }, { names: ['Hoa Mai Xanh'] })).contributions
        .nameContained,
    ).toBe(1)
  })

  test('an empty step list counts nothing; distinct below the review band', () => {
    const s = scorePair(feat({ location: north(0) }, { location: north(10) }), {
      ...DEFAULT_MATCHER_CONFIG,
      distance: [],
    })
    expect(s.contributions.distance).toBeUndefined()
    expect(
      scorePair(feat({ names: ['Hoa Mai'] }, { names: ['Phuong Nam'], location: north(0) })).band,
    ).toBe('distinct')
  })
})

describe('blockPairs', () => {
  test('finds pairs by cell, phone and rare name token; skips oversized blocks and far name pairs', () => {
    const es = [
      entity({ id: 'a', names: ['Hoa Mai'], location: north(0) }),
      entity({ id: 'b', names: ['Phuong Nam'], location: north(300) }),
      entity({ id: 'c', names: ['Bao Long'], phones: ['0901234567'] }),
      entity({ id: 'd', names: ['Kim Ngan'], phones: ['0901234567'], location: north(50_000) }),
      entity({ id: 'e', names: ['Thanh Cong'] }),
      entity({ id: 'f', names: ['Thanh Cong'], location: north(80_000) }),
      entity({ id: 'g', names: ['Thanh Cong'], location: north(160_000) }),
      entity({
        id: 'h',
        names: ['Hoa Mai'],
        location: { ...north(2000), accuracyM: 1500, method: 'geocode', level: 'ward' },
      }),
    ].map(prepareEntity)
    const { pairs, stats } = blockPairs(es)
    const keys = pairs.map((p) => `${p.a.id}${p.b.id}`).sort()
    expect(keys).toContain('ab')
    expect(keys).toContain('cd')
    expect(keys).toContain('ef')
    expect(keys).toContain('eg')
    expect(keys).not.toContain('fg')
    expect(keys).toContain('ah')
    // f and g share two tokens: counted once per block.
    expect(stats.farNamePairs).toBe(2)
    expect(stats.pairs).toBe(pairs.length)
    expect(stats.byKind.cell).toBeGreaterThan(0)

    const many = Array.from({ length: 40 }, (_, i) =>
      prepareEntity(entity({ id: `p${i}`, names: [`Distinct${i}`], phones: ['0909999999'] })),
    )
    const r = blockPairs(many)
    expect(r.stats.oversizedPhoneBlocks).toBe(1)
    expect(r.pairs).toHaveLength(0)
    const names = Array.from({ length: 70 }, (_, i) =>
      prepareEntity(entity({ id: `n${i}`, names: ['Hoang Long'] })),
    )
    expect(blockPairs(names).stats.oversizedNameBlocks).toBe(2)
  })

  test('scales linearly: 20 000 venues across Vietnam stay well under 30 pairs per venue', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
    const words = ['Hoa', 'Mai', 'Long', 'Nam', 'Phuong', 'Kim', 'Bao', 'Sao', 'Minh', 'Thanh']
    const es = Array.from({ length: 20_000 }, (_, i) =>
      prepareEntity(
        entity({
          id: `v${String(i).padStart(5, '0')}`,
          names: [`${words[Math.floor(rnd() * 10)]} ${words[Math.floor(rnd() * 10)]} ${i % 97}`],
          phones: [`09${String(Math.floor(rnd() * 1e8)).padStart(8, '0')}`],
          location: { lat: 8.6 + rnd() * 14.4, lng: 102.2 + rnd() * 7.2, accuracyM: null },
        }),
      ),
    )
    const started = Date.now()
    const { stats } = blockPairs(es)
    const ms = Date.now() - started
    expect(stats.pairs / stats.entities).toBeLessThan(30)
    expect(ms).toBeLessThan(30_000)
  }, 60_000)
})

describe('merge log', () => {
  const merge = (id: string, from: string, into: string): MergeLogEvent => ({
    id,
    kind: 'merge',
    fromVenueId: from,
    intoVenueId: into,
  })
  const split = (id: string, undoes: string, from: string, into: string): MergeLogEvent => ({
    id,
    kind: 'split',
    undoesEventId: undoes,
    fromVenueId: from,
    intoVenueId: into,
  })

  test('chains resolve to the root; a split releases one edge and keeps the rest', () => {
    const f = foldMergeLog([merge('1', 'a', 'b'), merge('2', 'b', 'c'), merge('3', 'd', 'a')])
    expect(Object.fromEntries(mergedIntoMap(f))).toEqual({ a: 'c', b: 'c', d: 'c' })
    const g = foldMergeLog([
      merge('1', 'a', 'b'),
      merge('2', 'b', 'c'),
      merge('3', 'd', 'a'),
      split('4', '1', 'a', 'b'),
    ])
    expect(Object.fromEntries(mergedIntoMap(g))).toEqual({ b: 'c', d: 'a' })
    expect(g.activeMerges).toEqual(new Set(['2', '3']))
  })

  test('invalid events are rejected, not applied', () => {
    const f = foldMergeLog([
      merge('1', 'a', 'b'),
      merge('2', 'a', 'c'), // a already absorbed
      merge('3', 'b', 'a'), // cycle
      merge('4', 'x', 'x'),
      split('5', '9', 'a', 'b'), // undoes nothing
      split('6', '1', 'a', 'b'),
      split('7', '1', 'a', 'b'), // twice
    ])
    expect(f.rejected).toEqual(['2', '3', '4', '5', '7'])
    expect(f.edges.size).toBe(0)
    expect(canMerge(new Map(), 'a', 'b')).toBe(true)
  })

  test('rootOf detects a corrupt cycle', () => {
    const edges = new Map([
      ['a', { into: 'b', eventId: '1' }],
      ['b', { into: 'a', eventId: '2' }],
    ])
    expect(() => rootOf(edges, 'a')).toThrow(/cycle/)
  })

  test('property: the projection always equals replaying only the merges that were not undone', () => {
    const venues = ['a', 'b', 'c', 'd', 'e', 'f']
    const op = fc.oneof(
      fc.record({
        t: fc.constant('merge' as const),
        from: fc.constantFrom(...venues),
        into: fc.constantFrom(...venues),
      }),
      fc.record({ t: fc.constant('split' as const), k: fc.nat({ max: 20 }) }),
    )
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        const log: MergeLogEvent[] = []
        let n = 0
        for (const o of ops) {
          const cur = foldMergeLog(log)
          if (o.t === 'merge') {
            if (canMerge(cur.edges, o.from, rootOf(cur.edges, o.into))) {
              log.push(merge(String(++n), o.from, rootOf(cur.edges, o.into)))
            }
          } else {
            const active = [...cur.activeMerges]
            if (active.length === 0) continue
            const id = active[o.k % active.length]!
            const ev = log.find((e) => e.id === id)!
            log.push(split(String(++n), id, ev.fromVenueId, ev.intoVenueId))
          }
        }
        const f = foldMergeLog(log)
        expect(f.rejected).toEqual([])
        const kept = log.filter((e) => e.kind === 'merge' && f.activeMerges.has(e.id))
        expect(mergedIntoMap(foldMergeLog(kept))).toEqual(mergedIntoMap(f))
        // No venue is its own canonical, and every canonical venue is a root.
        for (const [v, root] of mergedIntoMap(f)) {
          expect(root).not.toBe(v)
          expect(f.edges.has(root)).toBe(false)
        }
      }),
    )
  })
})

describe('labels to evaluation pairs', () => {
  const snap = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    names: ['Hoa Mai'],
    phones: ['0901234567'],
    location: { lat: 10.8, lng: 106.7, accuracyM: 1200, method: 'geocode', level: 'ward' },
    pitchTypes: ['5'],
    addresses: [],
    websites: [],
    sourceFamilies: ['osm:node/1', 3],
    ...over,
  })
  const label = (
    id: string,
    l: string,
    source: string,
    a: unknown = snap('a'),
    b: unknown = snap('b'),
  ) => ({
    id,
    venueAId: 'a',
    venueBId: 'b',
    label: l,
    source,
    entityA: a,
    entityB: b,
  })

  test('the latest label of a pair wins; snapshots become entities', () => {
    const pairs = labelsToEvalPairs([
      label('1', 'same', 'operator_merge'),
      label('2', 'different', 'operator_split'),
    ])
    expect(pairs).toHaveLength(1)
    expect(pairs[0]).toMatchObject({
      id: 'label-2',
      category: 'operator_split',
      label: 'different',
    })
    expect(pairs[0]!.a).toEqual({
      id: 'a',
      names: ['Hoa Mai'],
      phones: ['0901234567'],
      location: { lat: 10.8, lng: 106.7, accuracyM: 1200, method: 'geocode', level: 'ward' },
      pitchTypes: ['5'],
      addresses: [],
      websites: [],
      sourceFamilies: ['osm:node/1'],
    })
  })

  test('unusable snapshots and unknown labels are left out', () => {
    const odd = { ...label('3', 'same', 's'), venueAId: 'c' }
    expect(
      labelsToEvalPairs([
        label('1', 'same', 's', { id: 'a' }),
        { ...label('2', 'maybe', 's'), venueAId: 'x' },
        { ...odd, entityA: null },
        { ...label('4', 'same', 's', snap('a', { location: { lat: 'x' } })), venueAId: 'z' },
      ]),
    ).toEqual([
      expect.objectContaining({ id: 'label-4', a: expect.objectContaining({ location: null }) }),
    ])
    expect(snapshotEntity(5)).toBeNull()
    expect(snapshotEntity({ id: 3 })).toBeNull()
  })
})

describe('matcher config store form', () => {
  test('a version stored before ADR 0048 loads with the new terms at their defaults', async () => {
    const { MatcherConfigSchema, DEFAULT_MATCHER_CONFIG_JSON, matcherConfigFromJson } =
      await import('../../src/venue-resolution/domain/config-schema')
    const { coarseStrong: _c, ...oldName } = DEFAULT_MATCHER_CONFIG_JSON.name
    const { pitchCount: _p, ...rest } = DEFAULT_MATCHER_CONFIG_JSON
    const stored = {
      ...rest,
      version: 'er-v1',
      name: oldName,
      vetoes: { maxAutoMergeDistanceM: 400 },
    }
    const cfg = matcherConfigFromJson(MatcherConfigSchema.parse(stored))
    expect(cfg.name.coarseStrong).toBe(DEFAULT_MATCHER_CONFIG.name.coarseStrong)
    expect(cfg.pitchCount).toEqual(DEFAULT_MATCHER_CONFIG.pitchCount)
    expect(cfg.vetoes.requireGeographyOrContact).toBe(true)
    expect(MatcherConfigSchema.parse(DEFAULT_MATCHER_CONFIG_JSON)).toEqual(
      DEFAULT_MATCHER_CONFIG_JSON,
    )
  })
})

describe('the same front door (ADR 0089)', () => {
  const at = (...addresses: string[]) => ({ addresses })
  const same = [
    '66B Trieu Khuc, Phuong Thanh Liet, Thanh pho Ha Noi (Thanh Xuan cu)',
    '66b P. Trieu Khuc, Phuong Thanh Xuan Bac, Quan Thanh Xuan, Ha Noi, Viet Nam',
  ] as const

  test('the key is number, street and province, whatever the ward', () => {
    expect(same.map(streetKeyOf)).toEqual(['66b|trieu khuc|ha noi', '66b|trieu khuc|ha noi'])
    expect(streetKeyOf('Hall 2, 12 Duong Le Loi, Q.1, TP.HCM')).toBe('12|le loi|ho chi minh')
    // A number in an alley is a door of its own, not number 262.
    expect(streetKeyOf('262/13/2 D. Luy Ban Bich, Ho Chi Minh 70000, Vietnam')).toBe(
      '262/13/2|luy ban bich|ho chi minh',
    )
    for (const a of ['Trieu Khuc, Ha Noi', '12 Le Loi', '']) {
      expect(streetKeyOf(a)).toBeNull()
    }
  })

  test('without pins it joins one name in two wards, and nothing less', () => {
    const score = (a: Partial<MatchEntity>, b: Partial<MatchEntity>) => scorePair(feat(a, b))
    expect(score(at(same[0]), at(same[1]))).toMatchObject({ band: 'auto_merge', vetoes: [] })
    // Same name, another number, street or province.
    for (const other of [
      '68 Trieu Khuc, Ha Noi',
      '66B Le Loi, Ha Noi',
      '66B Trieu Khuc, Da Nang',
    ]) {
      expect(score(at(same[0]), at(other)).band).not.toBe('auto_merge')
    }
    // Another name at the same door, and sibling halls.
    expect(score(at(same[0]), { ...at(same[1]), names: ['Lotus'] }).band).not.toBe('auto_merge')
    const halls = score(
      { ...at(same[0]), names: ['Hoa Mai 1'] },
      { ...at(same[1]), names: ['Hoa Mai 2'] },
    )
    expect(halls.band).not.toBe('auto_merge')
    // One name inside the other, also with pins side by side; never with another number.
    const long = { ...at(same[1]), names: ['Hoa Mai Thanh Xuan Bac Trieu Khuc'] }
    expect(score(at(same[0]), long)).toMatchObject({ band: 'auto_merge', vetoes: [] })
    expect(
      score({ ...at(same[0]), names: ['Hoa Mai 2'] }, { ...long, names: ['Hoa Mai 3 Trieu Khuc'] })
        .band,
    ).not.toBe('auto_merge')
    // Two pins decide by themselves.
    const pins = feat(
      { ...at(same[0]), location: north(0) },
      { ...at(same[1]), location: north(900) },
    )
    expect(scorePair(pins).band).not.toBe('auto_merge')
  })

  test('a name that is only the address joins nothing else at that door', () => {
    const door = ['41 Phuong Liet, Ha Noi'] as const
    const score = (x: string, y: string) =>
      scorePair(feat({ names: [x], ...at(...door) }, { names: [y], ...at(...door) })).band
    expect(score('San cau long 41 Phuong Liet', 'PUMP Pickleball 41 Phuong Liet')).toBe('review')
    expect(score('San cau long Pump', 'PUMP Pickleball Phuong Liet')).toBe('auto_merge')
  })

  test('courts one source lists apart, each for another sport, wait for a person', () => {
    const court = (name: string, m: number, family: string) => ({
      names: [name],
      location: north(m),
      sourceFamilies: [family],
      addresses: [],
    })
    const tennis = court('S1 Tennis Court 3', 0, 'osm:way/1')
    const of = (b: ReturnType<typeof court>) => scorePair(feat(tennis, b))
    expect(of(court('S1 Basketball Court 3', 20, 'osm:way/1'))).toMatchObject({
      band: 'review',
      vetoes: ['separate_courts'],
    })
    // The same sport twice, or another source's page about the place, is one venue.
    expect(of(court('S1 Tennis Court 3', 20, 'osm:way/1')).band).toBe('auto_merge')
    expect(of(court('S1 Pickleball 3', 10, 'directory_site:x.vn')).band).toBe('auto_merge')
    // A neighbourhood's name under two sports is not one place.
    expect(of(court('S1 Pickleball 3', 40, 'directory_site:x.vn')).vetoes).toEqual([
      'separate_courts',
    ])
  })

  test('the sports a name says', () => {
    const named = (name: string) =>
      [...prepareEntity(entity({ id: 'x', names: [name] })).namedSports].sort()
    expect(named('San bong Dien Luc')).toEqual(['football'])
    expect(named('San bong tennis Khong Quan')).toEqual(['tennis'])
    expect(named('San bong ro va bong chuyen')).toEqual(['basketball', 'volleyball'])
    expect(named('Table Tennis Club')).toEqual(['table_tennis'])
    expect(named('San bong da - cau long Hoa Mai')).toEqual(['badminton', 'football'])
    expect(named('Hoa Mai Sport')).toEqual([])
  })

  test('the address alone brings a pair up for scoring', () => {
    const list = [
      prepareEntity(entity({ id: 'a', names: ['Hoa'], ...at(same[0]) })),
      prepareEntity(entity({ id: 'b', names: ['Lan'], ...at(same[1]) })),
    ]
    expect(blockPairs(list).stats.byKind).toEqual({ cell: 0, phone: 0, name: 0, street: 1 })
  })
})
