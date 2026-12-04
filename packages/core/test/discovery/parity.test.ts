import {
  DiscoveryProblemCode,
  MatchPitchType,
  MinTrust,
  pitchType,
  routes,
  SuggestionReason,
  VenueStatus,
} from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  MATCH_PITCH_TYPE_VALUES,
  VENUE_PITCH_TYPE_VALUES,
  VENUE_STATUS_VALUES,
} from '../../src/db/schema-discovery'
import {
  DEFAULT_DISCOVERY_CONFIG,
  DiscoveryError,
  discoveryErrorBase,
  TRUST_RANK,
} from '../../src/discovery/domain'

describe('database CHECK lists mirror the contract enums', () => {
  test('venue status, venue pitch type, match pitch type', () => {
    expect([...VENUE_STATUS_VALUES]).toEqual(VenueStatus.options)
    expect([...VENUE_PITCH_TYPE_VALUES]).toEqual(pitchType.options)
    expect([...MATCH_PITCH_TYPE_VALUES]).toEqual(MatchPitchType.options)
  })

  test('every status has a trust rank and a weight; minTrust levels are statuses', () => {
    expect(Object.keys(TRUST_RANK).sort()).toEqual([...VenueStatus.options].sort())
    expect(Object.keys(DEFAULT_DISCOVERY_CONFIG.venue.statusWeight).sort()).toEqual(
      [...VenueStatus.options].sort(),
    )
    for (const m of MinTrust.options) expect(VenueStatus.options).toContain(m)
  })

  test('suggestion reasons are the five documented codes', () => {
    expect(SuggestionReason.options).toEqual([
      'level_match',
      'nearby',
      'reliable',
      'recently_active',
      'unpaid_obligation',
    ])
  })
})

describe('problem codes', () => {
  test('every core code maps to a generic class; the error carries both', () => {
    for (const c of DiscoveryProblemCode.options) {
      if (c === 'rate_limited') continue
      const e = new DiscoveryError(c)
      expect(e.problemCode).toBe(c)
      expect(e.code).toBe(discoveryErrorBase(c))
      expect(e.message).toBe(c)
      expect(e.name).toBe('DiscoveryError')
    }
    expect(discoveryErrorBase('discovery_profile_required')).toBe('conflict')
    expect(new DiscoveryError('invalid_location', 'why').message).toBe('why')
  })

  test('the discovery routes document 429 and their problem codes', () => {
    for (const name of [
      'searchVenues',
      'searchOpenMatches',
      'discoverMatchesForClub',
      'suggestOpponents',
    ] as const) {
      expect(routes[name].responses).toHaveProperty('429')
      expect(routes[name].responses[400].description).toContain('radius_too_large')
    }
  })
})
