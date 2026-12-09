import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { clusterVenues, DEFAULT_CLUSTER_OPTIONS, pitchTypeOf } from '../src/osm-extract/cluster'
import type { ExtractFeature } from '../src/osm-extract/parse'
import { feature, offset, squareGeometry } from './osm-extract-helpers'

const o = { lat: 10.75, lng: 106.7 }
const at = (northM: number, eastM: number, sideM = 30) => ({ ...offset(o, northM, eastM), sideM })

describe('pitchTypeOf', () => {
  const g = (side: number) => ({ tags: {}, geometry: squareGeometry(10, 106, side) })
  test('futsal is 5-a-side whatever its size', () => {
    expect(
      pitchTypeOf({ tags: { sport: 'soccer;futsal' }, geometry: squareGeometry(10, 106, 0) }),
    ).toBe('5')
  })
  test.each([
    [0, null], // a point
    [10, null], // 100 m2: too small to tell
    [30, '5'], // 900
    [38, '5'], // 1444
    [50, '7'], // 2500
    [63, '7'], // 3969
    [100, '11'], // 10 000
    [122, '11'], // 14 884
    [130, null], // 16 900: a whole ground
  ])('side %i m -> %s', (side, want) => {
    expect(pitchTypeOf(g(side))).toBe(want)
  })
})

describe('clusterVenues: sports centres', () => {
  test('pitches inside an area centre make one venue named after the centre', () => {
    const centre = feature(
      'way/100',
      'centre',
      at(0, 0, 200),
      { name: 'Big Centre', phone: '1', sport: 'multi' },
      { football: false, timestamp: '2024-01-01T00:00:00.000Z' },
    )
    const p1 = feature('way/2', 'pitch', at(20, 20), { name: 'Pitch B', surface: 'grass' })
    const p2 = feature(
      'way/1',
      'pitch',
      at(-20, -20, 50),
      { lit: 'yes' },
      {
        timestamp: '2025-01-01T00:00:00.000Z',
      },
    )
    const { venues, stats } = clusterVenues([p1, centre, p2])
    expect(venues).toHaveLength(1)
    const v = venues[0]!
    expect(v).toMatchObject({
      ref: 'way/100',
      name: 'Big Centre',
      centre: 'way/100',
      members: ['way/1', 'way/2'],
      pitchTypes: ['5', '7'],
      geometry: centre.geometry,
      timestamp: '2025-01-01T00:00:00.000Z',
      disused: false,
    })
    // Centre tags first, then named pitches, then the rest.
    expect(v.tags).toMatchObject({
      leisure: 'sports_centre',
      name: 'Big Centre',
      sport: 'multi',
      surface: 'grass',
      lit: 'yes',
    })
    expect(stats).toEqual({
      pitches: 2,
      centres: 1,
      footballCentres: 1,
      pitchesInCentres: 2,
      venues: 1,
      unnamedVenues: 0,
    })
  })

  test('a pitch inside nested centres goes to the smallest', () => {
    const outer = feature('way/10', 'centre', at(0, 0, 500), { name: 'Park' }, { football: false })
    const inner = feature('way/11', 'centre', at(0, 0, 100), { name: 'Inner' }, { football: false })
    const p = feature('way/1', 'pitch', at(0, 0))
    const { venues } = clusterVenues([outer, inner, p])
    expect(venues.map((v) => [v.ref, v.members])).toEqual([['way/11', ['way/1']]])
  })

  test('a pitch just outside the box is inside within the margin only', () => {
    const c = feature('way/10', 'centre', at(0, 0, 100), { name: 'C' }, { football: false })
    // Point pitch 55 m north of the centre point: 5 m outside the 100 m box.
    const p = feature('node/1', 'pitch', at(55, 0, 0), { name: 'P' })
    expect(clusterVenues([c, p]).venues.map((v) => v.ref)).toEqual(['way/10'])
    expect(
      clusterVenues([c, p], { ...DEFAULT_CLUSTER_OPTIONS, centreMarginM: 0 }).venues.map(
        (v) => v.ref,
      ),
    ).toEqual(['node/1'])
  })

  test('a football centre without pitches is a venue; another centre without pitches is not', () => {
    const football = feature(
      'way/10',
      'centre',
      at(0, 0, 100),
      { name: 'Soccer' },
      { football: true },
    )
    const swim = feature(
      'way/11',
      'centre',
      at(5000, 0, 100),
      { name: 'Pool' },
      { football: false },
    )
    const { venues, stats } = clusterVenues([football, swim])
    expect(venues.map((v) => [v.ref, v.members])).toEqual([['way/10', []]])
    expect(stats.footballCentres).toBe(1)
  })

  test('a centre is never inside itself, and a disused venue needs every part disused', () => {
    const c = feature('way/10', 'centre', at(0, 0, 100), { name: 'C', disused: 'yes' })
    const p = feature('way/1', 'pitch', at(0, 0), { abandoned: 'yes' })
    expect(clusterVenues([c, p]).venues[0]!.disused).toBe(true)
    const q = feature('way/2', 'pitch', at(10, 10))
    expect(clusterVenues([c, p, q]).venues[0]!.disused).toBe(false)
  })
})

describe('clusterVenues: loose pitches', () => {
  test('same name close together: one venue, ref of the lowest named member', () => {
    const a = feature('way/7', 'pitch', at(0, 0), { name: 'Green Field' })
    const b = feature('way/3', 'pitch', at(0, 40), { name: 'green  field' })
    const c = feature('way/1', 'pitch', at(0, 80))
    const { venues, stats } = clusterVenues([a, b, c])
    expect(venues).toHaveLength(1)
    expect(venues[0]).toMatchObject({
      ref: 'way/3',
      name: 'green  field',
      centre: null,
      members: ['way/1', 'way/3', 'way/7'],
    })
    expect(venues[0]!.geometry.areaM2).toBe(2700)
    expect(stats.pitchesInCentres).toBe(0)
  })

  test('the same name far apart stays two venues; different names next to each other too', () => {
    const a = feature('way/1', 'pitch', at(0, 0), { name: 'Alpha' })
    const b = feature('way/2', 'pitch', at(0, 200), { name: 'Alpha' })
    const c = feature('way/3', 'pitch', at(0, 35), { name: 'Beta' })
    const { venues } = clusterVenues([a, b, c])
    expect(venues.map((v) => v.members)).toEqual([['way/1'], ['way/2'], ['way/3']])
  })

  test('an unnamed pitch joins the nearest named one', () => {
    const a = feature('way/1', 'pitch', at(0, 0), { name: 'Alpha' })
    const b = feature('way/2', 'pitch', at(0, 100), { name: 'Beta' })
    const u = feature('way/3', 'pitch', at(0, 70))
    const { venues } = clusterVenues([a, b, u])
    expect(venues.map((v) => [v.name, v.members])).toEqual([
      ['Alpha', ['way/1']],
      ['Beta', ['way/2', 'way/3']],
    ])
  })

  test('unnamed pitches together make an unnamed venue; the operator names it when tagged', () => {
    const u1 = feature('way/1', 'pitch', at(0, 0))
    const u2 = feature('way/2', 'pitch', at(0, 35))
    const lone = feature('way/3', 'pitch', at(5000, 0), { operator: ' School 5 ' })
    const { venues, stats } = clusterVenues([u1, u2, lone])
    expect(venues.map((v) => [v.ref, v.name, v.members])).toEqual([
      ['way/1', null, ['way/1', 'way/2']],
      ['way/3', 'School 5', ['way/3']],
    ])
    expect(stats.unnamedVenues).toBe(1)
  })

  test('in an unnamed centre, the most frequent pitch name wins', () => {
    const c = feature('way/100', 'centre', at(0, 0, 300), {}, { football: false })
    const parts = [
      feature('way/1', 'pitch', at(0, 0), { name: 'Rare' }),
      feature('way/2', 'pitch', at(0, 40)),
      feature('way/3', 'pitch', at(0, 80), { name: 'Common' }),
      feature('way/4', 'pitch', at(40, 80), { name: 'COMMON' }),
    ]
    const { venues } = clusterVenues([c, ...parts])
    expect(venues.map((v) => [v.ref, v.name, v.members.length])).toEqual([['way/100', 'Common', 4]])
  })

  test('point-mapped centres group with pitches by name', () => {
    const c = feature('node/50', 'centre', at(0, 0, 0), { name: 'Club' }, { football: false })
    const p = feature('way/1', 'pitch', at(0, 20), { name: 'Club', sport: 'futsal' })
    const { venues, stats } = clusterVenues([c, p])
    expect(venues).toHaveLength(1)
    expect(venues[0]).toMatchObject({ ref: 'node/50', centre: 'node/50', members: ['way/1'] })
    // A point centre has no area: the pitches give the geometry.
    expect(venues[0]!.geometry).toEqual(p.geometry)
    expect(stats.footballCentres).toBe(0)
  })

  test('a football point centre alone is a venue at its point; another one is dropped', () => {
    const f = feature('node/50', 'centre', at(0, 0, 0), { name: 'Kick' }, { football: true })
    const n = feature('node/51', 'centre', at(5000, 0, 0), { name: 'Gym' }, { football: false })
    const { venues } = clusterVenues([f, n])
    expect(venues.map((v) => [v.ref, v.members, v.geometry])).toEqual([['node/50', [], f.geometry]])
  })

  test('a group with several point centres picks the football one', () => {
    const c1 = feature('node/50', 'centre', at(0, 0, 0), { name: 'Hub' }, { football: false })
    const c2 = feature('node/60', 'centre', at(0, 10, 0), { name: 'Hub' }, { football: true })
    expect(clusterVenues([c1, c2]).venues.map((v) => v.ref)).toEqual(['node/60'])
  })

  test('join distance is configurable', () => {
    const a = feature('way/1', 'pitch', at(0, 0), { name: 'A' })
    const b = feature('way/2', 'pitch', at(0, 80), { name: 'A' })
    expect(clusterVenues([a, b]).venues).toHaveLength(2)
    expect(clusterVenues([a, b], { joinDistanceM: 60, centreMarginM: 10 }).venues).toHaveLength(1)
  })

  test('empty input', () => {
    expect(clusterVenues([])).toEqual({
      venues: [],
      stats: {
        pitches: 0,
        centres: 0,
        footballCentres: 0,
        pitchesInCentres: 0,
        venues: 0,
        unnamedVenues: 0,
      },
    })
  })
})

describe('clusterVenues: properties', () => {
  const featureArb = fc
    .record({
      kind: fc.constantFrom('pitch', 'pitch', 'pitch', 'centre', 'pointCentre'),
      north: fc.integer({ min: 0, max: 600 }),
      east: fc.integer({ min: 0, max: 600 }),
      side: fc.integer({ min: 15, max: 150 }),
      name: fc.option(fc.constantFrom('A', 'B', 'C'), { nil: undefined }),
      football: fc.boolean(),
    })
    .map((r) => r)
  const features = fc.array(featureArb, { maxLength: 40 }).map((list) =>
    list.map((r, i): ExtractFeature => {
      const role = r.kind === 'pitch' ? 'pitch' : 'centre'
      const side = r.kind === 'pointCentre' ? 0 : r.kind === 'centre' ? r.side * 3 : r.side
      return feature(
        `way/${i + 1}`,
        role,
        at(r.north, r.east, side),
        r.name ? { name: r.name } : {},
        { football: role === 'pitch' || r.football },
      )
    }),
  )

  test('every pitch is in exactly one venue, and venue refs are unique and sorted', () => {
    fc.assert(
      fc.property(features, (list) => {
        const { venues, stats } = clusterVenues(list)
        const members = venues.flatMap((v) => v.members)
        const pitches = list.filter((f) => f.role === 'pitch').map((f) => f.ref)
        expect([...members].sort()).toEqual([...pitches].sort())
        const refs = venues.map((v) => v.ref)
        expect(new Set(refs).size).toBe(refs.length)
        expect(stats.venues).toBe(venues.length)
        expect(stats.unnamedVenues).toBe(venues.filter((v) => v.name === null).length)
        for (const v of venues) {
          expect(v.ref === v.centre || v.members.includes(v.ref)).toBe(true)
        }
      }),
    )
  })

  // The original order check: reorders by a key that depends on the ref and a seed.
  const reordered = fc.property(features, fc.integer(), (list, seed) => {
    const shuffled = [...list].sort(
      (a, b) => ((a.ref.length * 31 + seed) % 7) - ((b.ref.length * 17 + seed) % 7),
    )
    expect(clusterVenues(shuffled).venues.map((v) => [v.ref, v.members])).toEqual(
      clusterVenues(list).venues.map((v) => [v.ref, v.members]),
    )
  })

  test('the result does not depend on input order', () => {
    fc.assert(reordered)
  })

  test('regression: fast-check seed -996188960 (an unnamed pitch tied between two groups)', () => {
    // CI found this on main after #31: way/8 lay as close to way/4 as to way/10.
    fc.assert(reordered, { seed: -996188960 })
  })

  test('any permutation gives an identical result, stats included', () => {
    fc.assert(
      fc.property(
        features.chain((list) =>
          fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length })),
        ),
        ([list, permuted]) => {
          expect(clusterVenues(permuted)).toEqual(clusterVenues(list))
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('clusterVenues: ties are canonical', () => {
  const permutations = <T>(xs: T[]): T[][] =>
    xs.length <= 1
      ? [xs]
      : xs.flatMap((x, i) =>
          permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
        )

  test('an unnamed pitch equally close to two named groups joins the lowest ref', () => {
    // Two differently named pitches drawn on the same spot: every distance to them is equal.
    const b = feature('way/7', 'pitch', at(0, 0), { name: 'B' })
    const a = feature('way/3', 'pitch', at(0, 0), { name: 'A' })
    const loose = feature('way/5', 'pitch', at(0, 40))
    for (const order of permutations([b, a, loose])) {
      const { venues } = clusterVenues(order)
      expect(venues.map((v) => [v.ref, v.members])).toEqual([
        ['way/3', ['way/3', 'way/5']],
        ['way/7', ['way/7']],
      ])
    }
  })

  test('a pitch inside two equally small centres belongs to the lowest ref', () => {
    const c9 = feature('way/9', 'centre', at(0, 0, 200), { name: 'Nine' }, { football: true })
    const c4 = feature('way/4', 'centre', at(0, 0, 200), { name: 'Four' }, { football: true })
    const p = feature('way/1', 'pitch', at(10, 10))
    for (const order of permutations([c9, p, c4])) {
      const { venues } = clusterVenues(order)
      expect(venues.map((v) => [v.ref, v.members])).toEqual([
        ['way/4', ['way/1']],
        ['way/9', []],
      ])
    }
  })

  test('features sharing a ref and role are ordered by content', () => {
    const x = feature('way/2', 'pitch', at(0, 0), { name: 'X' })
    const y = feature('way/2', 'pitch', at(0, 0), { name: 'Y' })
    expect(clusterVenues([x, y])).toEqual(clusterVenues([y, x]))
  })
})
