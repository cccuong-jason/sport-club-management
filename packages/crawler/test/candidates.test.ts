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
