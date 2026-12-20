import 'server-only'
import type { OwnPlayerCard } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import type { PlayerCardData, TeamCardData } from '@/components/cards/TradingCards'
import { isSport, percent } from '@/lib/format'
import { familyOf } from '@/lib/sport'
import type { TeamSummary } from './player'

const DASH = '–'

/**
 * The card's display data, from the player's own card. Only strengths that are established
 * and public appear on the card face; the owner sees every number on the profile page.
 */
export async function playerCardData(card: OwnPlayerCard): Promise<PlayerCardData> {
  const [t, tp] = await Promise.all([getTranslations('PlayerCard'), getTranslations('Profile')])
  const tProvince = await getTranslations('SeoPages.provinces')
  const r = card.reputation
  const showUp = percent(r.showUpRate)
  return {
    name: card.profile.displayName,
    // The card's positions are football positions today (ADR 0039): the field family.
    family: familyOf('football'),
    positions: card.profile.positions.map((p) => t(`positions.${p}`)),
    levelBand: card.level?.band ?? null,
    levelLabel: card.level ? t('level.band', { band: card.level.band }) : tp('card.unrated'),
    subtitle: card.profile.homeProvince
      ? tProvince.has(card.profile.homeProvince)
        ? tProvince(card.profile.homeProvince)
        : null
      : null,
    stats: [
      { label: tp('card.matches'), value: r.matchesPlayed },
      { label: tp('card.showUp'), value: showUp === null ? DASH : `${showUp}%` },
      { label: tp('card.streak'), value: r.showUpStreak },
    ],
    strengths: card.attributes
      .filter((a) => a.public && a.established && a.value !== null)
      .map((a) => t(`attributes.${a.attribute}`)),
    strengthsLabel: t('strengths.title'),
    visibility: {
      public: card.profile.visibility === 'public',
      label: t(`visibility.${card.profile.visibility}`),
    },
  }
}

/** A team's squad card. */
export async function teamCardData(team: TeamSummary, badge?: string): Promise<TeamCardData> {
  const [t, tSports, tShell] = await Promise.all([
    getTranslations('Teams'),
    getTranslations('Sports'),
    getTranslations('Shell'),
  ])
  return {
    name: team.clubName,
    family: familyOf(team.sport),
    sportLabel: isSport(team.sport) ? tSports(team.sport) : team.sport,
    roleLabel: tShell(`roles.${team.role}`),
    badge,
    stats: [
      { label: t('stats.members'), value: team.activeMembers },
      { label: t('stats.matches'), value: team.matches ?? DASH },
    ],
  }
}
