import { describe, expect, test } from 'vitest'
import { clusterVenues, DEFAULT_CLUSTER_OPTIONS as OPTS } from '../src/osm-extract/cluster'
import { addCourtVenues, courtSportsOf, sportsFrom } from '../src/osm-extract/courts'
import { mapExtractDocument } from '../src/osm-extract/adapter'
import type { ExtractFeature } from '../src/osm-extract/parse'
import { mapOverpass, overpassQuery } from '../src/sources/osm'
import { venueCandidate } from '@scm/contract'
import { feature, offset, testArea } from './osm-extract-helpers'
import { stored } from './helpers'

const at = { lat: 10.72, lng: 106.72 }
const build = (features: ExtractFeature[]) =>
  addCourtVenues(features, clusterVenues(features, OPTS).venues, OPTS)

const doc = (body: unknown, kind: 'osm-overpass' | 'osm-extract') =>
  stored({
    source: 'osm',
    sourceRef: 'x',
    url: null,
    kind,
    contentType: 'application/json',
    bytes: new TextEncoder().encode(JSON.stringify(body)),
    httpStatus: 200,
    fetchedAt: '2026-12-05T02:00:00.000Z',
    publishedAt: null,
  })
const facts = (c: { observations: { field: string; value: unknown }[] }) =>
  c.observations
    .filter((o) => ['sport', 'surface', 'pitch_types', 'pitch_count'].includes(o.field))
    .map((o) => [o.field, o.value])

describe('court tags', () => {
  test('sport tags first, the name only without one; private courts are left out', () => {
    expect(courtSportsOf({ sport: 'basketball;volleyball;golf' })).toEqual([
      'basketball',
      'volleyball',
    ])
    expect(courtSportsOf({ sport: 'beachvolleyball' })).toEqual(['volleyball'])
    expect(courtSportsOf({ name: 'San cau long Nu' })).toEqual(['badminton'])
    expect(courtSportsOf({ name: 'San bong Nu' })).toEqual([])
    expect(courtSportsOf({ sport: 'soccer', name: 'Tennis Nu' })).toEqual([])
    expect(courtSportsOf({ sport: 'tennis', access: 'private' })).toEqual([])
  })
  test('surface and cover count only when every court agrees', () => {
    const clay = { sport: 'tennis', surface: 'clay', covered: 'yes' }
    expect(sportsFrom(null, [clay, clay])).toEqual([
      { sport: 'tennis', courts: 2, surface: 'clay', cover: 'covered' },
    ])
    expect(sportsFrom(null, [clay, { sport: 'tennis', surface: 'acrylic' }])[0]).toMatchObject({
      courts: 2,
      surface: null,
    })
  })
})

describe('addCourtVenues', () => {
  test('a named centre counts its unnamed courts; football stays as it was', () => {
    const centre = feature('way/1', 'centre', { ...at, sideM: 120 }, { name: 'Pi Sports' })
    const courts = [0, 30].map((e, i) =>
      feature(`way/${i + 2}`, 'court', { ...offset(at, 0, e), sideM: 20 }, { sport: 'tennis' }),
    )
    const r = build([centre, ...courts])
    expect(r.venues).toHaveLength(1)
    expect(r.venues[0]).toMatchObject({
      ref: 'way/1',
      name: 'Pi Sports',
      football: false,
      members: [],
      sports: [{ sport: 'tennis', courts: 2 }],
    })
    const pitch = feature(
      'way/9',
      'pitch',
      { ...offset(at, 30, 0), sideM: 30 },
      { sport: 'soccer' },
    )
    const both = build([centre, ...courts, pitch])
    expect(both.venues).toHaveLength(1)
    expect(both.venues[0]).toMatchObject({
      members: ['way/9'],
      sports: [{ sport: 'tennis', courts: 2 }],
    })
    expect(both.venues[0]!.football).toBeUndefined()
  })
  test('loose courts need a name; one name next door is one venue', () => {
    const t = { sport: 'badminton', name: 'Rho Club' }
    const r = build([
      feature('way/5', 'court', { ...at, sideM: 15 }, t),
      feature('way/6', 'court', { ...offset(at, 0, 20), sideM: 15 }, t),
      feature('way/7', 'court', { ...offset(at, 0, 5_000), sideM: 15 }, t),
      feature('way/8', 'court', { ...offset(at, 900, 0), sideM: 15 }, { sport: 'tennis' }),
    ])
    expect(r.venues.map((v) => [v.ref, v.sports![0]!.courts])).toEqual([
      ['way/5', 2],
      ['way/7', 1],
    ])
    expect(r.stats).toEqual({ courts: 4, courtVenues: 2, unnamedCourts: 1 })
  })
})

describe('observations', () => {
  test('from the extract: no football facts on a tennis venue, both on a mixed one', () => {
    const centre = feature(
      'way/1',
      'centre',
      { ...at, sideM: 120 },
      { name: 'Pi Sports', surface: 'clay' },
    )
    const court = feature(
      'way/2',
      'court',
      { ...at, sideM: 20 },
      { sport: 'tennis', surface: 'clay' },
    )
    const pitch = feature(
      'way/9',
      'pitch',
      { ...offset(at, 30, 0), sideM: 30 },
      { sport: 'soccer' },
    )
    const map = (f: ExtractFeature[]) =>
      mapExtractDocument(
        doc(
          {
            format: 'osm-extract-area-v1',
            extract: { version: '2026-12-01T00:00:00.000Z' },
            venues: build(f).venues,
            notSeen: [],
          },
          'osm-extract',
        ),
      )
    const only = map([centre, court])
    expect(facts(only.candidates[0]!)).toEqual([
      ['sport', { sport: 'tennis', attr: 'offered', value: true }],
      ['sport', { sport: 'tennis', attr: 'courts', value: 1 }],
      ['sport', { sport: 'tennis', attr: 'surface', value: 'clay' }],
    ])
    const mixed = facts(map([centre, court, pitch]).candidates[0]!)
    expect(mixed).toContainEqual(['sport', { sport: 'football', attr: 'offered', value: true }])
    expect(mixed).toContainEqual(['pitch_count', 1])
    expect(venueCandidate.safeParse(only.candidates[0]).success).toBe(true)
  })
  test('from Overpass: the query asks for the other sports by name only', () => {
    const q = overpassQuery(testArea('a', { south: 10, west: 106, north: 11, east: 107 }))
    expect(q).toMatch(/table_tennis\)\(;\|\$\)"\]\["name"\]/)
    const el = (id: number, tags: object) => ({ type: 'node', id, lat: 10.7, lon: 106.7, tags })
    const r = mapOverpass(
      doc(
        {
          elements: [
            el(1, { name: 'Tau', sport: 'basketball', surface: 'concrete' }),
            el(2, { name: 'Phi', sport: 'soccer;tennis' }),
            el(3, { name: 'Chi', sport: 'soccer' }),
          ],
        },
        'osm-overpass',
      ),
    )
    expect(r.candidates.map(facts)).toEqual([
      [
        ['sport', { sport: 'basketball', attr: 'offered', value: true }],
        ['sport', { sport: 'basketball', attr: 'surface', value: 'concrete' }],
      ],
      [
        ['sport', { sport: 'football', attr: 'offered', value: true }],
        ['sport', { sport: 'tennis', attr: 'offered', value: true }],
      ],
      [],
    ])
  })
})
