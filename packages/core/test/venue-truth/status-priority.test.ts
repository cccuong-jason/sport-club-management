import { describe, expect, test } from 'vitest'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  deriveVenueStatus,
  isVerifyingSource,
  priorOf,
  suggestVerificationKind,
  venueConfidence,
  verificationPriority,
  weakestKeyField,
  type VenueStatusSignals,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)

const base: VenueStatusSignals = {
  statusFact: null,
  identitySources: 1,
  lastVerifyingAt: null,
  lastActivityAt: daysAgo(10),
  phoneUnreachableCount: 0,
}

describe('deriveVenueStatus', () => {
  test('one fresh source is unverified', () => {
    expect(deriveVenueStatus(base, NOW)).toEqual({
      status: 'unverified',
      reasons: ['single_source'],
    })
  })
  test('two independent sources on the location', () => {
    expect(deriveVenueStatus({ ...base, identitySources: 2 }, NOW).status).toBe('multi_source')
  })
  test('verified within N days, then it lapses', () => {
    expect(deriveVenueStatus({ ...base, lastVerifyingAt: daysAgo(30) }, NOW).status).toBe(
      'verified',
    )
    expect(deriveVenueStatus({ ...base, lastVerifyingAt: daysAgo(91) }, NOW).status).toBe(
      'unverified',
    )
  })
  test('closure signals beat verification', () => {
    const verified = { ...base, lastVerifyingAt: daysAgo(1) }
    expect(
      deriveVenueStatus({ ...verified, statusFact: { value: 'closed', confidence: 0.6 } }, NOW),
    ).toEqual({ status: 'possibly_closed', reasons: ['reported_closed'] })
    expect(
      deriveVenueStatus(
        { ...verified, statusFact: { value: 'temporarily_closed', confidence: 0.2 } },
        NOW,
      ).status,
    ).toBe('verified')
    expect(
      deriveVenueStatus({ ...verified, statusFact: { value: 'open', confidence: 1 } }, NOW).status,
    ).toBe('verified')
    expect(deriveVenueStatus({ ...verified, phoneUnreachableCount: 3 }, NOW).reasons).toEqual([
      'phone_unreachable',
    ])
  })
  test('a closed fact flags on its own only when a verifying source states it (ADR 0040)', () => {
    const closed = (over: object) =>
      deriveVenueStatus({ ...base, statusFact: { value: 'closed', confidence: 0.9, ...over } }, NOW)
    expect(closed({ verifying: false }).status).toBe('unverified')
    expect(closed({ verifying: true }).reasons).toEqual(['reported_closed'])
    // Left out (callers outside computeVenueTruth): counts as verifying.
    expect(closed({}).reasons).toEqual(['reported_closed'])
  })
  test('the closure-hint rule flags on its own, alongside other reasons', () => {
    expect(deriveVenueStatus({ ...base, closureHints: true }, NOW)).toEqual({
      status: 'possibly_closed',
      reasons: ['closure_hints'],
    })
    expect(
      deriveVenueStatus(
        { ...base, closureHints: true, phoneUnreachableCount: 9, lastVerifyingAt: daysAgo(1) },
        NOW,
      ).reasons,
    ).toEqual(['closure_hints', 'phone_unreachable'])
    expect(deriveVenueStatus({ ...base, closureHints: false }, NOW).status).toBe('unverified')
  })
  test('no activity for a year', () => {
    expect(deriveVenueStatus({ ...base, lastActivityAt: daysAgo(400) }, NOW).reasons).toEqual([
      'no_recent_activity',
    ])
    expect(deriveVenueStatus({ ...base, lastActivityAt: null }, NOW).status).toBe('possibly_closed')
  })
  test('owner_claimed only when flagged (Phase 3)', () => {
    expect(deriveVenueStatus({ ...base, ownerClaimed: true }, NOW).status).toBe('owner_claimed')
  })
})

describe('priority', () => {
  const facts = [
    { field: 'name' as const, confidence: 0.9 },
    { field: 'location' as const, confidence: 0.8 },
    { field: 'phone' as const, confidence: 0.5 },
    { field: 'zalo' as const, confidence: 0.7 },
    { field: 'price' as const, confidence: 0.2 },
    { field: 'price' as const, confidence: 0.4 },
  ]
  test('venue confidence is the mean over key facts, missing ones count 0', () => {
    // name .9, location .8, contact .7, price mean .3, hours 0
    expect(venueConfidence(facts)).toBeCloseTo((0.9 + 0.8 + 0.7 + 0.3 + 0) / 5, 4)
    expect(venueConfidence([])).toBe(0)
  })
  test('weakest key field', () => {
    expect(weakestKeyField(facts)).toBe('opening_hours')
    expect(weakestKeyField([...facts, { field: 'opening_hours', confidence: 1 }])).toBe('price')
  })
  test('demand x (1 - confidence)', () => {
    expect(verificationPriority(10, 0.25)).toBe(7.5)
    expect(verificationPriority(10, 1.5)).toBe(0)
    expect(verificationPriority(-1, 0)).toBe(0)
    expect(verificationPriority(2, 0)).toBeGreaterThan(verificationPriority(1, 0))
  })
  test('zalo inquiry when there is a number to ask', () => {
    expect(suggestVerificationKind(facts)).toBe('zalo_inquiry')
    expect(suggestVerificationKind([{ field: 'name' }])).toBe('operator_review')
  })
})

describe('config helpers', () => {
  test('field overrides and verifying sources', () => {
    expect(priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'google_places', 'location')).toBe(0.9)
    expect(priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'google_places', 'surface')).toBe(0.7)
    expect(isVerifyingSource(DEFAULT_VENUE_TRUTH_CONFIG, 'zalo_inquiry')).toBe(true)
    expect(isVerifyingSource(DEFAULT_VENUE_TRUTH_CONFIG, 'osm')).toBe(false)
  })
})
