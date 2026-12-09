import { describe, expect, test } from 'vitest'
import { candidateBuilder } from '../src/candidates'

const common = {
  source: 'web_page' as const,
  sourceRef: 'https://example.com/venue',
  fetchedAt: '2026-11-02T00:00:00Z',
  evidenceKey: null,
  extractor: 'test',
  observedAt: '2026-11-01T00:00:00Z',
}

describe('candidateBuilder', () => {
  test('emits only URL-valued photos and websites the ingest contract accepts', () => {
    const b = candidateBuilder(common)
    b.add('name', 'Alpha Pitch', { confidence: 0.9 })
    b.add('photo', 'https://cdn.example.com/a.jpg', { confidence: 0.5 })
    b.add('photo', 'snapshots/a.jpg', { confidence: 0.5 })
    b.add('photo', 'data:image/png;base64,AAAA', { confidence: 0.5 })
    b.add('website', 'not a url', { confidence: 0.5 })
    const { candidate, dropped } = b.build()
    expect(dropped).toBe(3)
    expect(candidate?.observations.map((o) => [o.field, o.value])).toEqual([
      ['name', 'Alpha Pitch'],
      ['photo', 'https://cdn.example.com/a.jpg'],
    ])
  })
})

describe('candidateBuilder: generated labels and evidence hashes (ADR 0040)', () => {
  const label = { key: 'nearStreet' as const, params: { place: 'Lotus Street' } }
  const hash = 'ab'.repeat(32)

  test('a candidate without a name carries its label; with a name it does not', () => {
    const unnamed = candidateBuilder({ ...common, nameLabel: label })
    unnamed.add('location', { lat: 10.7, lng: 106.7, accuracyM: 20 }, { confidence: 0.8 })
    expect(unnamed.build().candidate).toMatchObject({ nameLabel: label })

    const named = candidateBuilder({ ...common, nameLabel: label })
    named.add('name', 'Alpha Pitch', { confidence: 0.9 })
    expect(named.build().candidate!.nameLabel).toBeUndefined()
  })

  test('an invalid name is dropped and the label names the candidate instead', () => {
    const b = candidateBuilder({ ...common, nameLabel: label })
    b.add('name', 'x'.repeat(5000), { confidence: 0.9 })
    b.add('location', { lat: 10.7, lng: 106.7, accuracyM: 20 }, { confidence: 0.8 })
    const { candidate, dropped } = b.build()
    expect(dropped).toBe(1)
    expect(candidate!.nameLabel).toEqual(label)
  })

  test('no name and no label: no candidate', () => {
    const b = candidateBuilder(common)
    b.add('location', { lat: 10.7, lng: 106.7, accuracyM: 20 }, { confidence: 0.8 })
    expect(b.build().candidate).toBeNull()
  })

  test('every observation carries the evidence hash when given', () => {
    const b = candidateBuilder({ ...common, evidenceHash: hash })
    b.add('name', 'Alpha Pitch', { confidence: 0.9 })
    b.add('status', 'closed', { confidence: 0.7 })
    expect(b.build().candidate!.observations.map((o) => o.evidenceHash)).toEqual([hash, hash])
    const plain = candidateBuilder(common)
    plain.add('name', 'Alpha Pitch', { confidence: 0.9 })
    expect(plain.build().candidate!.observations[0]).not.toHaveProperty('evidenceHash')
  })
})
