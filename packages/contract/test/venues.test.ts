import { describe, expect, test } from 'vitest'
import {
  CompleteVerificationInput,
  VenueListQuery,
  buildOpenApiDocument,
  observationInput,
  routes,
  venueCandidate,
} from '../src'

const meta = {
  source: 'google_places' as const,
  sourceRef: 'place-1',
  observedAt: '2026-11-01T00:00:00Z',
  fetchedAt: '2026-11-02T00:00:00Z',
  evidenceKey: null,
  extractor: 'places-v1',
  extractorConfidence: null,
}

describe('venue ingest contract', () => {
  test('values are validated per field', () => {
    expect(
      observationInput.safeParse({ ...meta, field: 'phone', value: '+84999000000' }).success,
    ).toBe(true)
    expect(
      observationInput.safeParse({ ...meta, field: 'phone', value: '0999000000' }).success,
    ).toBe(false)
    expect(
      observationInput.safeParse({
        ...meta,
        field: 'price',
        value: {
          pitchType: '7',
          dayType: 'weekday',
          from: '17:00',
          to: '24:00',
          amountVnd: 300000,
          unit: 'hour',
        },
      }).success,
    ).toBe(true)
    expect(
      observationInput.safeParse({
        ...meta,
        field: 'price',
        value: {
          pitchType: '7',
          dayType: 'weekday',
          from: '17:00',
          to: '25:00',
          amountVnd: 1.5,
          unit: 'hour',
        },
      }).success,
    ).toBe(false)
    expect(
      observationInput.safeParse({
        ...meta,
        field: 'opening_hours',
        value: [{ days: [7], open: '05:00', close: '22:00' }],
      }).success,
    ).toBe(false)
    expect(observationInput.safeParse({ ...meta, field: 'status', value: 'gone' }).success).toBe(
      false,
    )
    expect(
      observationInput.safeParse({ ...meta, field: 'name', value: 'A', evidenceHash: 'abc' })
        .success,
    ).toBe(true)
  })
  test('photos must be absolute http(s) URLs', () => {
    const photo = (value: unknown) =>
      observationInput.safeParse({ ...meta, field: 'photo', value }).success
    expect(photo('https://cdn.example.com/venues/1.jpg')).toBe(true)
    expect(photo('http://example.com/a.png')).toBe(true)
    expect(photo('snapshots/abc.jpg')).toBe(false)
    expect(photo('')).toBe(false)
    expect(photo('javascript:alert(1)')).toBe(false)
    expect(photo('data:image/png;base64,AAAA')).toBe(false)
    expect(photo('ftp://example.com/a.jpg')).toBe(false)
    expect(photo(`https://example.com/${'a'.repeat(2048)}`)).toBe(false)
  })
  test('a candidate needs a name', () => {
    const base = { source: 'osm', sourceRef: 'node/1', fetchedAt: meta.fetchedAt }
    expect(
      venueCandidate.safeParse({
        ...base,
        observations: [{ ...meta, field: 'name', value: 'Alpha' }],
      }).success,
    ).toBe(true)
    const r = venueCandidate.safeParse({
      ...base,
      observations: [{ ...meta, field: 'lighting', value: true }],
    })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['observations'])
  })
})

describe('venue read contract', () => {
  test('query strings are coerced; near or box, never both', () => {
    expect(VenueListQuery.parse({ lat: '10.7', lng: '106.7' })).toMatchObject({
      lat: 10.7,
      lng: 106.7,
      limit: 20,
    })
    expect(
      VenueListQuery.parse({ minLat: '1', minLng: '2', maxLat: '3', maxLng: '4' }).maxLng,
    ).toBe(4)
    for (const bad of [
      {},
      { lat: '1' },
      { lat: '1', lng: '2', minLat: '1' },
      { minLat: '1', minLng: '2' },
      { minLat: '3', minLng: '2', maxLat: '1', maxLng: '4' },
      { lat: '1', lng: '2', priceMinVnd: '5', priceMaxVnd: '4' },
      { lat: '1', lng: '2', radiusM: '999999' },
      { lat: '1', lng: '2', limit: '500' },
    ]) {
      expect(VenueListQuery.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
  })
  test('an answered task needs answers', () => {
    expect(CompleteVerificationInput.safeParse({ outcome: 'answered' }).success).toBe(false)
    expect(CompleteVerificationInput.parse({ outcome: 'unreachable' }).answers).toEqual([])
  })
})

describe('venue routes', () => {
  test('are in the route table with problem responses and internal security', () => {
    expect(routes.listVenues.path).toBe('/venues')
    const doc = buildOpenApiDocument({ title: 't', version: '0' })
    const ingest = doc.paths['/internal/ingest']?.post as Record<string, unknown>
    expect(ingest.security).toEqual([{ internalToken: [] }])
    expect(ingest['x-required-role']).toBe('service')
    const venue = doc.paths['/venues/{slug}']?.get as {
      parameters: { name: string; in: string }[]
      responses: Record<string, { content?: Record<string, unknown> }>
    }
    expect(venue.parameters).toContainEqual(expect.objectContaining({ name: 'slug', in: 'path' }))
    expect(venue.responses['404']?.content).toHaveProperty('application/problem+json')
    expect(doc.components.securitySchemes).toHaveProperty('internalToken')
  })
})
