import {
  OwnPlayerCard,
  PLAYER_ATTRIBUTES,
  PlayerCardProblemCode,
  PlayerProfileInput,
  PlayerRatingInput,
  PROVINCE_IDS,
  PublicPlayerCard,
} from '@scm/contract'
import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  buildOwnCard,
  buildPublicCard,
  ownAttributes,
  publicStrengths,
  reputationView,
  type AttributeRow,
  type ProfileRow,
  type ReputationRow,
  type SkillRow,
} from '../../src/player-card/domain/card'
import { PLAYER_CARD_ERROR_CLASS, PlayerCardError } from '../../src/player-card/domain/errors'
import { base32, newShareSlug, SHARE_SLUG } from '../../src/player-card/domain/slug'
import { noCardImageRenderer } from '../../src/player-card/renderer'

const NOW = new Date('2027-03-01T00:00:00Z')
const FACE = { design: 'home_ground' as const, colour: null, photo: null, strengths: [] }
const profile: ProfileRow = {
  userId: '00000000-0000-4000-8000-000000000001',
  displayName: 'Striker Nine',
  positions: ['FWD', 'MID'],
  preferredFoot: 'left',
  homeProvince: 'da-nang',
  visibility: 'public',
  shareSlug: 'abcdefghijk23',
  termsVersion: '2026-12-09',
  consentedAt: NOW,
  createdAt: new Date('2026-12-10T00:00:00Z'),
}
const reputation: ReputationRow = {
  matchesPlayed: 12,
  noShows: 1,
  lateCancels: 0,
  fairPlayUpheld: 0,
  showUpStreak: 6,
  bestShowUpStreak: 8,
  punctualStreak: 3,
  bestPunctualStreak: 5,
  lastMatchAt: NOW,
  memberSince: new Date('2026-12-11T00:00:00Z'),
}
const skill: SkillRow = {
  mu: 29.3,
  sigma: 3.2,
  ratedMatches: 12,
  provincePercentile: 0.81234,
  bandPublic: true,
}
const attr = (over: Partial<AttributeRow>): AttributeRow => ({
  attribute: 'pace',
  mean: 4.4,
  ratings: 12,
  raters: 9,
  teams: 5,
  established: true,
  publicStrength: true,
  ...over,
})

describe('own card', () => {
  test('shows every attribute, values only with enough raters, and the full level', () => {
    const card = buildOwnCard(profile, reputation, skill, [
      attr({}),
      attr({ attribute: 'defending', mean: 2.1234, raters: 3, publicStrength: false }),
      attr({
        attribute: 'stamina',
        mean: 3.9,
        raters: 2,
        established: false,
        publicStrength: false,
      }),
    ])
    expect(() => OwnPlayerCard.parse(card)).not.toThrow()
    expect(card.attributes).toHaveLength(PLAYER_ATTRIBUTES.length)
    const by = Object.fromEntries(card.attributes.map((a) => [a.attribute, a]))
    expect(by.pace).toMatchObject({ value: 4.4, public: true })
    expect(by.defending).toMatchObject({ value: 2.12, public: false })
    expect(by.stamina).toMatchObject({ value: null, ratings: 12 })
    expect(by.shooting).toEqual({
      attribute: 'shooting',
      value: null,
      ratings: 0,
      teams: 0,
      established: false,
      public: false,
    })
    expect(card.level).toEqual({
      band: 4,
      provisional: false,
      mu: 29.3,
      sigma: 3.2,
      ratedMatches: 12,
      provincePercentile: 0.812,
      public: true,
    })
    expect(card.reputation.badges).toEqual([{ id: 'matches10' }, { id: 'punctual5' }])
    expect(card.reputation.memberSince).toBe('2026-12-11T00:00:00.000Z')
  })

  test('before any projection: empty reputation, no level', () => {
    const card = buildOwnCard(
      { ...profile, preferredFoot: null, homeProvince: null },
      null,
      null,
      [],
    )
    expect(card.level).toBeNull()
    expect(card.reputation).toMatchObject({
      matchesPlayed: 0,
      showUpRate: null,
      lowSample: true,
      memberSince: profile.createdAt.toISOString(),
      badges: [],
    })
    expect(
      buildOwnCard(profile, null, { ...skill, provincePercentile: null }, []).level!
        .provincePercentile,
    ).toBeNull()
  })

  test('reputation view rounds the rate', () => {
    expect(reputationView(reputation, NOW).showUpRate).toBe(0.923)
  })
})

describe('public card', () => {
  test('reputation first, a public band, strengths only, Open Graph fields', () => {
    const card = buildPublicCard(
      profile,
      reputation,
      skill,
      [
        attr({ attribute: 'passing', mean: 4.1 }),
        attr({}),
        attr({ attribute: 'defending', mean: 1.4, publicStrength: false }),
      ],
      NOW,
      null,
    )
    expect(() => PublicPlayerCard.parse({ ...card, face: FACE })).not.toThrow()
    expect(card.level).toEqual({ band: 4 })
    expect(card.strengths.map((s) => s.attribute)).toEqual(['pace', 'passing'])
    expect(card.strengths[0]).toEqual({ attribute: 'pace', value: 4.4, ratings: 12, teams: 5 })
    expect(card.og).toEqual({
      type: 'profile',
      path: '/p/abcdefghijk23',
      titleKey: 'PlayerCard.og.title',
      descriptionKey: 'PlayerCard.og.description',
      params: { name: 'Striker Nine', matches: 12, showUpPercent: 92, band: 4 },
      imageUrl: null,
      imageWidth: 1200,
      imageHeight: 630,
    })
    // Nothing private on the public card.
    const json = JSON.stringify(card)
    for (const k of ['mu', 'sigma', 'provincePercentile', 'userId', 'raters', 'defending'])
      expect(json).not.toContain(`"${k}"`)
  })

  test('no band while it is not public or still provisional', () => {
    expect(
      buildPublicCard(profile, null, { ...skill, bandPublic: false }, [], NOW, null).level,
    ).toBeNull()
    expect(buildPublicCard(profile, null, { ...skill, sigma: 6 }, [], NOW, null).level).toBeNull()
    const empty = buildPublicCard(profile, null, null, [], NOW, 'https://img/x.png')
    expect(empty.level).toBeNull()
    expect(empty.og.params).toMatchObject({ showUpPercent: '', band: '', matches: 0 })
    expect(empty.og.imageUrl).toBe('https://img/x.png')
  })

  test('never a weak or unestablished attribute, at most three (property)', () => {
    const row = fc.record({
      attribute: fc.constantFrom(...PLAYER_ATTRIBUTES),
      mean: fc.double({ min: 1, max: 5, noNaN: true }),
      ratings: fc.integer({ min: 0, max: 40 }),
      raters: fc.integer({ min: 0, max: 40 }),
      teams: fc.integer({ min: 0, max: 10 }),
      established: fc.boolean(),
      publicStrength: fc.boolean(),
    })
    fc.assert(
      fc.property(fc.uniqueArray(row, { selector: (r) => r.attribute }), (rows) => {
        const shown = publicStrengths(rows)
        expect(shown.length).toBeLessThanOrEqual(3)
        for (const s of shown) {
          const src = rows.find((r) => r.attribute === s.attribute)!
          expect(src.publicStrength && src.established).toBe(true)
          expect(src.teams).toBeGreaterThan(0)
        }
        for (let i = 1; i < shown.length; i++)
          expect(shown[i - 1]!.value).toBeGreaterThanOrEqual(shown[i]!.value)
      }),
    )
  })

  test('own attributes hide values rated by fewer than three people (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 }), (raters) => {
        const [a] = ownAttributes([attr({ raters })])
        expect(a!.value === null).toBe(raters < 3)
      }),
    )
  })
})

describe('share slugs', () => {
  test('RFC 4648 base32 vectors (lower case, unpadded)', () => {
    const enc = (s: string) => base32(new TextEncoder().encode(s))
    expect(enc('')).toBe('')
    expect(enc('f')).toBe('my')
    expect(enc('fo')).toBe('mzxq')
    expect(enc('foo')).toBe('mzxw6')
    expect(enc('foob')).toBe('mzxw6yq')
    expect(enc('fooba')).toBe('mzxw6ytb')
    expect(enc('foobar')).toBe('mzxw6ytboi')
  })

  test('13 characters from 64 random bits, matching the contract pattern', () => {
    for (let i = 0; i < 50; i++) expect(newShareSlug()).toMatch(SHARE_SLUG)
    expect(newShareSlug((n) => new Uint8Array(n))).toBe('aaaaaaaaaaaaa')
    expect(newShareSlug((n) => new Uint8Array(n).fill(255))).toBe('7777777777776')
  })
})

describe('errors and contract', () => {
  test('every problem code has a class and builds an error', () => {
    for (const code of PlayerCardProblemCode.options) {
      const e = new PlayerCardError(code)
      expect(e.problemCode).toBe(code)
      expect(e.code).toBe(PLAYER_CARD_ERROR_CLASS[code])
      expect(['conflict', 'forbidden', 'not_found', 'validation_failed']).toContain(e.code)
    }
  })

  test('province ids are the city and province areas of the crawler', () => {
    const file = new URL('../../../crawler/config/areas.json', import.meta.url)
    const areas = JSON.parse(readFileSync(file, 'utf8')) as {
      areas: { id: string; kind: string }[]
    }
    const ids = areas.areas
      .filter((a) => a.kind === 'city' || a.kind === 'province')
      .map((a) => a.id)
    expect([...PROVINCE_IDS].sort()).toEqual([...ids].sort())
  })

  test('profile input: display name rules, distinct positions, defaults', () => {
    const ok = PlayerProfileInput.parse({
      displayName: 'Ace',
      positions: ['GK'],
      acceptedTermsVersion: '2026-12-09',
    })
    expect(ok).toMatchObject({ preferredFoot: null, homeProvince: null })
    const bad = (over: object) => PlayerProfileInput.safeParse({ ...ok, ...over }).success
    expect(bad({ displayName: 'A' })).toBe(false)
    expect(bad({ displayName: 'x'.repeat(41) })).toBe(false)
    expect(bad({ positions: [] })).toBe(false)
    expect(bad({ positions: ['GK', 'GK'] })).toBe(false)
    expect(bad({ homeProvince: 'atlantis' })).toBe(false)
  })

  test('rating input needs at least one score within 1..5', () => {
    expect(PlayerRatingInput.safeParse({}).success).toBe(false)
    expect(PlayerRatingInput.safeParse({ pace: 6 }).success).toBe(false)
    expect(PlayerRatingInput.safeParse({ pace: 0 }).success).toBe(false)
    expect(PlayerRatingInput.safeParse({ pace: 5, stamina: 1 }).success).toBe(true)
  })

  test('the default renderer renders nothing', async () => {
    expect(noCardImageRenderer.imageUrl({ slug: 'x', generatedAt: '' })).toBeNull()
    const card = buildPublicCard(profile, null, null, [], NOW, null)
    await expect(
      noCardImageRenderer.render({ ...card, face: FACE }, { locale: 'vi', width: 1, height: 1 }),
    ).resolves.toBeNull()
  })
})
