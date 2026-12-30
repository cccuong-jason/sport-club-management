import {
  PLAYER_ATTRIBUTES,
  type OwnPlayerCard,
  type PlayerAttribute,
  type PlayerPosition,
  type PreferredFoot,
  type ProvinceId,
  type PublicPlayerCard,
  type ReputationView,
} from '@scm/contract'
import { visibleToOwner } from './aggregate'
import { earnedBadges, isLowSample, showUpRate, type Reputation } from './reputation'
import { PLAYER_CARD_RULES, type PlayerCardRules } from './rules'
import { isProvisional, levelBand } from './skill'

/*
 * Card views (ADR 0039), pure. The public card is built only from rows the card reader may
 * see (RLS already hides weak attributes and a non-public band); it filters again here, so
 * either wall alone keeps weak attributes off the card.
 */

export type ProfileRow = {
  userId: string
  displayName: string
  positions: string[]
  preferredFoot: PreferredFoot | null
  homeProvince: string | null
  visibility: 'private' | 'public'
  shareSlug: string | null
  termsVersion: string
  consentedAt: Date
  createdAt: Date
}

export type ReputationRow = Reputation & { memberSince: Date }

export type SkillRow = {
  mu: number
  sigma: number
  ratedMatches: number
  provincePercentile: number | null
  bandPublic: boolean
}

export type AttributeRow = {
  attribute: PlayerAttribute
  mean: number
  ratings: number
  raters: number
  teams: number
  established: boolean
  publicStrength: boolean
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

const EMPTY_REPUTATION: Reputation = {
  matchesPlayed: 0,
  noShows: 0,
  lateCancels: 0,
  fairPlayUpheld: 0,
  showUpStreak: 0,
  bestShowUpStreak: 0,
  punctualStreak: 0,
  bestPunctualStreak: 0,
  lastMatchAt: null,
}

/** Reputation as both views show it; before the first projection, an empty record. */
export function reputationView(
  row: ReputationRow | null,
  memberSince: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): ReputationView {
  const r = row ?? EMPTY_REPUTATION
  const rate = showUpRate(r)
  return {
    matchesPlayed: r.matchesPlayed,
    noShows: r.noShows,
    lateCancels: r.lateCancels,
    showUpRate: rate === null ? null : round(rate, 3),
    lowSample: isLowSample(r, rules.reputation.lowSampleCommitments),
    fairPlayReportsUpheld: r.fairPlayUpheld,
    memberSince: (row?.memberSince ?? memberSince).toISOString(),
    showUpStreak: r.showUpStreak,
    bestShowUpStreak: r.bestShowUpStreak,
    punctualStreak: r.punctualStreak,
    bestPunctualStreak: r.bestPunctualStreak,
    badges: earnedBadges(r).map((id) => ({ id })),
  }
}

export function profileView(p: ProfileRow): OwnPlayerCard['profile'] {
  return {
    displayName: p.displayName,
    positions: p.positions as PlayerPosition[],
    preferredFoot: p.preferredFoot,
    homeProvince: p.homeProvince as ProvinceId | null,
    visibility: p.visibility,
    shareSlug: p.shareSlug,
    acceptedTermsVersion: p.termsVersion,
    consentedAt: p.consentedAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
  }
}

/** Every attribute for its owner; a value only once enough people rated it. */
export function ownAttributes(
  rows: readonly AttributeRow[],
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): OwnPlayerCard['attributes'] {
  return PLAYER_ATTRIBUTES.map((attribute) => {
    const r = rows.find((x) => x.attribute === attribute)
    if (!r)
      return { attribute, value: null, ratings: 0, teams: 0, established: false, public: false }
    return {
      attribute,
      value: visibleToOwner(r, rules.ratings) ? round(r.mean, 2) : null,
      ratings: r.ratings,
      teams: r.teams,
      established: r.established,
      public: r.publicStrength,
    }
  })
}

export function buildOwnCard(
  profile: ProfileRow,
  reputation: ReputationRow | null,
  skill: SkillRow | null,
  attributes: readonly AttributeRow[],
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): OwnPlayerCard {
  return {
    profile: profileView(profile),
    reputation: reputationView(reputation, profile.createdAt, rules),
    level: skill
      ? {
          band: levelBand(skill.mu, rules.skill),
          provisional: isProvisional(skill.sigma, rules.skill),
          mu: round(skill.mu, 2),
          sigma: round(skill.sigma, 2),
          ratedMatches: skill.ratedMatches,
          provincePercentile:
            skill.provincePercentile === null ? null : round(skill.provincePercentile, 3),
          public: skill.bandPublic,
        }
      : null,
    attributes: ownAttributes(attributes, rules),
  }
}

/** Public strengths: established, flagged, strongest first, at most the configured number. */
export function publicStrengths(
  rows: readonly AttributeRow[],
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): PublicPlayerCard['strengths'] {
  return rows
    .filter((r) => r.publicStrength && r.established && r.ratings > 0 && r.teams > 0)
    .sort(
      (a, b) =>
        b.mean - a.mean ||
        PLAYER_ATTRIBUTES.indexOf(a.attribute) - PLAYER_ATTRIBUTES.indexOf(b.attribute),
    )
    .slice(0, rules.ratings.maxPublicStrengths)
    .map((r) => ({
      attribute: r.attribute,
      value: round(r.mean, 1),
      ratings: r.ratings,
      teams: r.teams,
    }))
}

export const CARD_IMAGE = { width: 1200, height: 630 } as const

export function buildPublicCard(
  profile: ProfileRow,
  reputation: ReputationRow | null,
  skill: SkillRow | null,
  attributes: readonly AttributeRow[],
  now: Date,
  imageUrl: string | null,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Omit<PublicPlayerCard, 'face'> {
  const slug = profile.shareSlug!
  const rep = reputationView(reputation, profile.createdAt, rules)
  const level =
    skill && skill.bandPublic && !isProvisional(skill.sigma, rules.skill)
      ? { band: levelBand(skill.mu, rules.skill) }
      : null
  const strengths = publicStrengths(attributes, rules)
  return {
    slug,
    displayName: profile.displayName,
    positions: profile.positions as PlayerPosition[],
    preferredFoot: profile.preferredFoot,
    homeProvince: profile.homeProvince as ProvinceId | null,
    reputation: rep,
    level,
    strengths,
    og: {
      type: 'profile',
      path: `/p/${slug}`,
      titleKey: 'PlayerCard.og.title',
      descriptionKey: 'PlayerCard.og.description',
      params: {
        name: profile.displayName,
        matches: rep.matchesPlayed,
        showUpPercent: rep.showUpRate === null ? '' : Math.round(rep.showUpRate * 100),
        band: level?.band ?? '',
      },
      imageUrl,
      imageWidth: CARD_IMAGE.width,
      imageHeight: CARD_IMAGE.height,
    },
    generatedAt: now.toISOString(),
  }
}
