import {
  CARD_SPORTS,
  isCardSport,
  type CardSport,
  type PlayerSportsView,
  type PlayerSportView,
} from '@scm/contract'
import { earnedBadges, showUpRate, type Reputation } from '../player-card/domain/reputation'

/* A player's sports (ADR 0070), pure: which ones there are, and which is the main one. */

export type SportPositionRow = { sport: string; positions: string[]; shared: boolean }
export type SportReputationRow = Reputation & { sport: string }

export type PlayerSportsFacts = {
  /** The player's own list, in the order they picked it. */
  listed: readonly string[]
  positions: readonly SportPositionRow[]
  reputations: readonly SportReputationRow[]
  /** The sports of the teams they are in. */
  clubSports: readonly string[]
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

/** One sport's row as its owner sees it, whether it is one a card can show or not. */
export function sportView<S extends string>(
  sport: S,
  position: SportPositionRow | undefined,
  r: SportReputationRow | undefined,
): Omit<PlayerSportView, 'sport' | 'listed'> & { sport: S } {
  const rate = r ? showUpRate(r) : null
  return {
    sport,
    positions: position?.positions ?? [],
    positionShared: position?.shared ?? false,
    matchesPlayed: r?.matchesPlayed ?? 0,
    noShows: r?.noShows ?? 0,
    lateCancels: r?.lateCancels ?? 0,
    showUpRate: rate === null ? null : round3(rate),
    showUpStreak: r?.showUpStreak ?? 0,
    badges: r ? earnedBadges(r) : [],
  }
}

/**
 * Every sport the player has anything to do with, the main one first: most matches played, then
 * the order they picked, then the order of the sports. Without any, football.
 */
export function playerSports(facts: PlayerSportsFacts): PlayerSportsView {
  const listed = facts.listed.filter(isCardSport)
  const known = [
    ...listed,
    ...CARD_SPORTS.filter(
      (s) =>
        facts.positions.some((p) => p.sport === s) ||
        facts.reputations.some((r) => r.sport === s && r.matchesPlayed > 0) ||
        facts.clubSports.includes(s),
    ),
  ]
  const ids = [...new Set<CardSport>(known.length > 0 ? known : ['football'])]
  const views: PlayerSportView[] = ids.map((sport) => ({
    ...sportView(
      sport,
      facts.positions.find((p) => p.sport === sport),
      facts.reputations.find((r) => r.sport === sport),
    ),
    listed: listed.includes(sport),
  }))
  // The first of the most played: a tie keeps the order above.
  const main = views.reduce((best, v) => (v.matchesPlayed > best.matchesPlayed ? v : best))
  return { main: main.sport, sports: [main, ...views.filter((v) => v !== main)] }
}
