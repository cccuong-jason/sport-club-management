import { describe, expect, test } from 'vitest'
import { candidateBuilder } from '../src/candidates'
import { addOsmTagObservations, mapOverpass, osmAdapter, osmAddress } from '../src/sources/osm'
import { stored } from './helpers'

/* The tag reading shared by the Overpass and the extract sources (ADR 0038). */

const builder = () =>
  candidateBuilder({
    source: 'osm',
    sourceRef: 'way/1',
    fetchedAt: '2026-12-08T00:00:00.000Z',
    evidenceKey: null,
    extractor: 'test',
    observedAt: '2026-12-08T00:00:00.000Z',
  })

const fields = (tags: Record<string, string>) => {
  const b = builder()
  b.add('name', 'Pitch One', { confidence: 0.9 })
  addOsmTagObservations(b, tags)
  const { candidate } = b.build()
  return Object.fromEntries((candidate?.observations ?? []).map((o) => [o.field, o.value]))
}

describe('osmAddress', () => {
  test.each([
    [{ 'addr:full': '12 Le Loi, District 1' }, '12 Le Loi, District 1'],
    [
      { 'addr:housenumber': '5', 'addr:street': 'Tran Phu', 'addr:city': 'Da Nang' },
      '5 Tran Phu, Da Nang',
    ],
    [
      { 'addr:quarter': 'Ward 3', 'addr:district': 'District 7', 'addr:province': 'HCMC' },
      'Ward 3, District 7, HCMC',
    ],
    [{ 'addr:street': 'Tran Phu' }, null],
    [{}, null],
  ])('%j', (tags, expected) => {
    expect(osmAddress(tags)).toBe(expected)
  })
})

describe('addOsmTagObservations', () => {
  test('reads phones, website, hours, surface, lights, futsal and disused', () => {
    const f = fields({
      'contact:phone': '0903 123 456; ',
      'contact:website': 'ftp://x; https://pitch.example.vn',
      opening_hours: 'Mo-Su 06:00-22:00',
      surface: 'artificial_turf',
      lit: 'yes',
      sport: 'soccer;futsal',
      'disused:leisure': 'pitch',
    })
    expect(f.phone).toBeDefined()
    expect(f.website).toBe('https://pitch.example.vn')
    expect(f.opening_hours).toBeDefined()
    expect(f.lighting).toBe(true)
    expect(f.pitch_types).toEqual(['5'])
    expect(f.status).toBe('closed')
  })

  test('nothing but the name from bare tags', () => {
    expect(Object.keys(fields({ sport: 'soccer' }))).toEqual(['name'])
  })
})

describe('Overpass source edges', () => {
  test('fetch is not supported; an invalid element is skipped', async () => {
    await expect(
      osmAdapter().fetch({ source: 'osm', ref: 'x' }, {} as never),
    ).rejects.toMatchObject({
      code: 'not_supported',
    })
    const body = {
      elements: [{ type: 'node', id: 1, lat: 99, lon: 400, tags: { name: '' + 'x'.repeat(500) } }],
    }
    const r = mapOverpass(
      stored({
        source: 'osm',
        sourceRef: 'overpass:a',
        url: null,
        kind: 'osm-overpass',
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(body)),
        httpStatus: 200,
        fetchedAt: '2026-12-08T00:00:00.000Z',
        publishedAt: null,
      }),
    )
    expect(r.candidates).toEqual([])
    expect(r.skipped).toContain('invalid_candidate')
  })
})
