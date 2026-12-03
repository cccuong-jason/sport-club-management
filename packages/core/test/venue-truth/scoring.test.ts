import { describe, expect, test } from 'vitest'
import type { PriceValue } from '@scm/contract'
import {
  DEFAULT_VENUE_TRUTH_CONFIG as CFG,
  combineSupport,
  decayFactor,
  groupIndependent,
  observationWeight,
  scoreField,
  sourceFamily,
  type ScoredObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)

const price = (amountVnd: number): PriceValue => ({
  pitchType: '7',
  dayType: 'weekday',
  from: '17:00',
  to: '22:00',
  amountVnd,
  unit: 'hour',
})

const o = (
  p: Partial<ScoredObservation> & Pick<ScoredObservation, 'source' | 'sourceRef'>,
): ScoredObservation => ({
  field: 'price',
  value: price(300_000),
  observedAt: NOW,
  ...p,
})

describe('decay and weights', () => {
  test('half-life halves the weight', () => {
    expect(decayFactor(NOW, NOW, 90)).toBe(1)
    expect(decayFactor(daysAgo(90), NOW, 90)).toBeCloseTo(0.5)
    expect(decayFactor(new Date(NOW.getTime() + 86_400_000), NOW, 90)).toBe(1)
  })
  test('price decays faster than location', () => {
    const at = daysAgo(180)
    const p = observationWeight(o({ source: 'osm', sourceRef: 'n1', observedAt: at }), NOW)
    const l = observationWeight(
      o({
        source: 'osm',
        sourceRef: 'n1',
        observedAt: at,
        field: 'location',
        value: { lat: 0, lng: 0, accuracyM: null },
      }),
      NOW,
    )
    expect(p).toBeLessThan(l)
  })
  test('weight = prior x extractor confidence x weight x decay, per-field priors win', () => {
    expect(observationWeight(o({ source: 'web_page', sourceRef: 'u' }), NOW)).toBeCloseTo(0.5)
    expect(
      observationWeight(
        o({ source: 'web_page', sourceRef: 'u', extractorConfidence: 0.5, weight: 0.5 }),
        NOW,
      ),
    ).toBeCloseTo(0.125)
    expect(observationWeight(o({ source: 'google_places', sourceRef: 'p' }), NOW)).toBeCloseTo(0.4)
    expect(observationWeight(o({ source: 'web_page', sourceRef: 'u', weight: -1 }), NOW)).toBe(0)
  })
  test('noisy-OR support', () => {
    expect(combineSupport([])).toBe(0)
    expect(combineSupport([0.5, 0.5])).toBeCloseTo(0.75)
    expect(combineSupport([2])).toBe(1)
  })
})

describe('independence', () => {
  test('source families', () => {
    expect(sourceFamily('directory_site', 'https://www.dir.vn/a/1')).toBe('directory_site:dir.vn')
    expect(sourceFamily('directory_site', 'https://dir.vn/b/2')).toBe('directory_site:dir.vn')
    expect(sourceFamily('facebook_page', 'https://m.facebook.com/SanA/posts/1')).toBe(
      'facebook_page:facebook.com/sana',
    )
    expect(sourceFamily('tiktok', 'https://tiktok.com/')).toBe('tiktok:tiktok.com/')
    expect(sourceFamily('google_places', 'ChIJ123')).toBe('google_places:ChIJ123')
    expect(sourceFamily('player_checkin', 'checkin:1', 'u1')).toBe('player_checkin:user:u1')
    expect(sourceFamily('web_page', 'http://[bad')).toBe('web_page:http://[bad')
  })
  test('groups by family and by evidence hash, transitively', () => {
    const groups = groupIndependent([
      { source: 'directory_site', sourceRef: 'https://a.vn/1', evidenceHash: 'H' },
      { source: 'directory_site', sourceRef: 'https://b.vn/1', evidenceHash: 'H' },
      { source: 'directory_site', sourceRef: 'https://b.vn/2' },
      { source: 'osm', sourceRef: 'node/1' },
    ])
    expect(groups).toEqual([[0, 1, 2], [3]])
  })
})

describe('scoreField', () => {
  test('no observations, no fact', () => {
    expect(scoreField([], NOW)).toBeNull()
  })
  test('rejects mixed fields', () => {
    expect(() =>
      scoreField(
        [
          o({ source: 'osm', sourceRef: 'a' }),
          o({ source: 'osm', sourceRef: 'a', field: 'name', value: 'x' }),
        ],
        NOW,
      ),
    ).toThrow()
  })
  test('one source: its value, its weight', () => {
    const s = scoreField(
      [o({ source: 'web_page', sourceRef: 'https://a.vn/x', observedAt: daysAgo(3) })],
      NOW,
    )!
    expect(s.value).toEqual(price(300_000))
    expect(s.confidence).toBeCloseTo(0.5 * 0.5 ** (3 / 90), 3)
    expect(s.supportingSources).toBe(1)
    expect(s.conflicting).toBe(false)
    expect(s.lastVerifiedAt).toEqual(daysAgo(3))
  })
  test('independent agreeing sources raise confidence; tolerance groups near prices', () => {
    const one = scoreField([o({ source: 'web_page', sourceRef: 'https://a.vn' })], NOW)!
    const two = scoreField(
      [
        o({ source: 'web_page', sourceRef: 'https://a.vn' }),
        o({ source: 'facebook_page', sourceRef: 'https://facebook.com/x', value: price(310_000) }),
      ],
      NOW,
    )!
    expect(two.confidence).toBeGreaterThan(one.confidence)
    expect(two.supportingSources).toBe(2)
  })
  test('copies (same evidence hash or same site) count once', () => {
    const copies = scoreField(
      [
        o({ source: 'directory_site', sourceRef: 'https://a.vn/1', evidenceHash: 'H' }),
        o({ source: 'directory_site', sourceRef: 'https://b.vn/1', evidenceHash: 'H' }),
        o({ source: 'directory_site', sourceRef: 'https://c.vn/1', evidenceHash: 'H' }),
      ],
      NOW,
    )!
    const single = scoreField([o({ source: 'directory_site', sourceRef: 'https://a.vn/1' })], NOW)!
    expect(copies.confidence).toBe(single.confidence)
    expect(copies.supportingSources).toBe(1)
  })
  test('a source that changed its value: the latest statement wins', () => {
    const s = scoreField(
      [
        o({
          source: 'google_places',
          sourceRef: 'p1',
          value: price(250_000),
          observedAt: daysAgo(200),
          extractorConfidence: 1,
        }),
        o({
          source: 'google_places',
          sourceRef: 'p1',
          value: price(350_000),
          observedAt: daysAgo(5),
          extractorConfidence: 0.6,
        }),
      ],
      NOW,
    )!
    expect((s.value as PriceValue).amountVnd).toBe(350_000)
    expect(s.supportingSources).toBe(1)
  })
  test('conflicting values: strongest cluster wins, flagged, confidence pulled down', () => {
    const obs = [
      o({
        source: 'zalo_inquiry',
        sourceRef: 'task:1',
        value: price(400_000),
        observedAt: daysAgo(10),
      }),
      o({
        source: 'web_page',
        sourceRef: 'https://a.vn',
        value: price(300_000),
        observedAt: daysAgo(10),
      }),
      o({
        source: 'facebook_page',
        sourceRef: 'https://facebook.com/a',
        value: price(300_000),
        observedAt: daysAgo(10),
      }),
    ]
    const s = scoreField(obs, NOW)!
    expect((s.value as PriceValue).amountVnd).toBe(400_000)
    expect(s.conflicting).toBe(true)
    const alone = scoreField([obs[0]!], NOW)!
    expect(s.confidence).toBeLessThan(alone.confidence)
  })
  test('a weak lone rival is not a conflict', () => {
    const s = scoreField(
      [
        o({ source: 'operator', sourceRef: 'task:1', value: price(400_000) }),
        o({
          source: 'tiktok',
          sourceRef: 'https://tiktok.com/@x/video/1',
          value: price(200_000),
          observedAt: daysAgo(300),
        }),
      ],
      NOW,
    )!
    expect(s.conflicting).toBe(false)
    expect((s.value as PriceValue).amountVnd).toBe(400_000)
  })
  test('confidence decays over time without new observations', () => {
    const obs = [o({ source: 'zalo_inquiry', sourceRef: 'task:1', observedAt: daysAgo(0) })]
    const fresh = scoreField(obs, NOW)!.confidence
    const later = scoreField(obs, new Date(NOW.getTime() + 180 * 86_400_000))!.confidence
    expect(later).toBeCloseTo(fresh / 4, 3)
  })
  test('ties go to the most recent cluster', () => {
    const s = scoreField(
      [
        o({
          source: 'web_page',
          sourceRef: 'https://a.vn',
          field: 'lighting',
          value: true,
          observedAt: daysAgo(1),
        }),
        o({
          source: 'web_page',
          sourceRef: 'https://b.vn',
          field: 'lighting',
          value: false,
          observedAt: daysAgo(1),
        }),
      ],
      NOW,
      { ...CFG, halfLifeDays: { ...CFG.halfLifeDays, lighting: 1e9 } },
    )!
    expect(s.conflicting).toBe(true)
    expect(s.confidence).toBeLessThan(0.5)
  })
})
