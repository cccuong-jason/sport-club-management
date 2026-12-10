import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  buildOwnCard,
  buildPublicCard,
  publicStrengths,
  reputationView,
  type AttributeRow,
  type ProfileRow,
} from '../../src/player-card/domain/card'
import {
  autoConfirmAt,
  autoConfirmDue,
  ratingClosesAt,
  rosterWindowOpen,
} from '../../src/player-card/domain/roster'
import {
  DAY_MS,
  HOUR_MS,
  PLAYER_CARD_RULES,
  type PlayerCardRules,
} from '../../src/player-card/domain/rules'
import {
  PLAYER_CARD_RULES_JSON,
  PlayerCardRulesSchema,
  playerCardRulesFromJson,
} from '../../src/player-card/domain/rules-schema'

/*
 * Rules from the config store (ADR 0044) reach the code that applies them: a value other
 * than PLAYER_CARD_RULES changes the outcome, and no rules at all keeps the defaults.
 */

/** A live value as the config store hands it over: validated JSON with some edits. */
function liveRules(edit: (r: typeof PLAYER_CARD_RULES_JSON) => void): PlayerCardRules {
  const json = structuredClone(PLAYER_CARD_RULES_JSON)
  edit(json)
  return playerCardRulesFromJson(PlayerCardRulesSchema.parse(json))
}

const NOW = new Date('2027-03-01T00:00:00Z')
const profile: ProfileRow = {
  userId: '00000000-0000-4000-8000-000000000001',
  displayName: 'Striker Nine',
  positions: ['FWD'],
  preferredFoot: null,
  homeProvince: null,
  visibility: 'public',
  shareSlug: 'abcdefghijk23',
  termsVersion: '2026-12-09',
  consentedAt: NOW,
  createdAt: new Date('2026-12-10T00:00:00Z'),
}
const strength = (attribute: AttributeRow['attribute'], mean: number): AttributeRow => ({
  attribute,
  mean,
  ratings: 12,
  raters: 4,
  teams: 5,
  established: true,
  publicStrength: true,
})
const strengths = [
  strength('pace', 4.6),
  strength('shooting', 4.4),
  strength('passing', 4.2),
  strength('dribbling', 4.0),
  strength('defending', 3.9),
]

describe('roster timing from live rules', () => {
  const end = new Date('2027-03-06T12:30:00Z')

  test('the submission window follows submitWindowDays', () => {
    const rules = liveRules((r) => (r.roster.submitWindowDays = 2))
    const twoDays = new Date(end.getTime() + 2 * DAY_MS)
    expect(rosterWindowOpen(end, twoDays, rules.roster)).toBe(true)
    expect(rosterWindowOpen(end, new Date(twoDays.getTime() + 1), rules.roster)).toBe(false)
    // The default window (7 days) is still open then.
    expect(rosterWindowOpen(end, new Date(twoDays.getTime() + 1))).toBe(true)
  })

  test('auto-confirmation follows autoConfirmHours, and null switches it off', () => {
    const at = new Date('2027-03-06T13:00:00Z')
    const sub = { status: 'submitted' as const, version: 1, submittedAt: at }
    const rules = liveRules((r) => (r.roster.autoConfirmHours = 6))
    const due = new Date(at.getTime() + 6 * HOUR_MS)
    expect(autoConfirmAt(sub, rules.roster)).toEqual(due)
    expect(autoConfirmDue(sub, due, rules.roster)).toBe(true)
    expect(autoConfirmDue(sub, due)).toBe(false)
    const off = liveRules((r) => (r.roster.autoConfirmHours = null))
    expect(autoConfirmAt(sub, off.roster)).toBeNull()
  })

  test('the rating window follows ratings.windowHours', () => {
    const confirmed = new Date('2027-03-07T00:00:00Z')
    const rules = liveRules((r) => (r.ratings.windowHours = 24))
    expect(ratingClosesAt(confirmed, rules.ratings.windowHours)).toEqual(
      new Date(confirmed.getTime() + 24 * HOUR_MS),
    )
    expect(ratingClosesAt(confirmed)).toEqual(
      new Date(confirmed.getTime() + PLAYER_CARD_RULES.ratings.windowHours * HOUR_MS),
    )
  })
})

describe('card views from live rules', () => {
  test('publicStrengths shows at most maxPublicStrengths', () => {
    expect(publicStrengths(strengths)).toHaveLength(PLAYER_CARD_RULES.ratings.maxPublicStrengths)
    const one = liveRules((r) => (r.ratings.maxPublicStrengths = 1))
    expect(publicStrengths(strengths, one).map((s) => s.attribute)).toEqual(['pace'])
    const five = liveRules((r) => (r.ratings.maxPublicStrengths = 5))
    expect(publicStrengths(strengths, five)).toHaveLength(5)
    const none = liveRules((r) => (r.ratings.maxPublicStrengths = 0))
    expect(buildPublicCard(profile, null, null, strengths, NOW, null, none).strengths).toEqual([])
  })

  test('low sample, level band and own view thresholds come from the rules passed', () => {
    const rules = liveRules((r) => {
      r.reputation.lowSampleCommitments = 1
      r.skill.bandEdges = [10, 20, 30, 40]
      r.ratings.ownViewMinRaters = 5
    })
    const rep = {
      matchesPlayed: 2,
      noShows: 0,
      lateCancels: 0,
      fairPlayUpheld: 0,
      showUpStreak: 2,
      bestShowUpStreak: 2,
      punctualStreak: 0,
      bestPunctualStreak: 0,
      lastMatchAt: NOW,
      memberSince: NOW,
    }
    expect(reputationView(rep, NOW).lowSample).toBe(true)
    expect(reputationView(rep, NOW, rules).lowSample).toBe(false)

    const skill = {
      mu: 15,
      sigma: 3,
      ratedMatches: 4,
      provincePercentile: null,
      bandPublic: true,
    }
    const rows = [strength('pace', 4.6)]
    const byDefault = buildOwnCard(profile, rep, skill, rows)
    const live = buildOwnCard(profile, rep, skill, rows, rules)
    expect(byDefault.level?.band).toBe(1)
    expect(live.level?.band).toBe(2)
    expect(byDefault.attributes.find((a) => a.attribute === 'pace')?.value).toBe(4.6)
    expect(live.attributes.find((a) => a.attribute === 'pace')?.value).toBeNull()
    expect(live.reputation.lowSample).toBe(false)
  })
})

describe('repository', () => {
  test('reads PLAYER_CARD_RULES only as the default of a rules parameter', () => {
    const dir = new URL('../../src/player-card/repository/', import.meta.url)
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const src = readFileSync(new URL(file, dir), 'utf8')
      expect(src, file).not.toMatch(/PLAYER_CARD_RULES\./)
    }
  })
})
