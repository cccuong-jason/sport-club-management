import { PROVINCE_CODES, type PublicStats } from '@scm/contract'
import { FINDER_SPORTS } from './finder'

/** From this many on, finished games are worth a number; until then the provinces stand there. */
export const GAMES_FROM = 50

export type LandingNumber = { id: 'games' | 'provinces' | 'sports' | 'venues'; value: number }

/**
 * The landing's numbers (ADR 0085), in their order. `null`: they could not be read, so only what is known without
 * the database is said. Never a zero.
 */
export function landingNumbers(stats: PublicStats | null): LandingNumber[] {
  const numbers: LandingNumber[] = [
    stats && stats.gamesFinished >= GAMES_FROM
      ? { id: 'games', value: stats.gamesFinished }
      : { id: 'provinces', value: stats?.provinces || Object.keys(PROVINCE_CODES).length },
    { id: 'sports', value: FINDER_SPORTS.length },
    { id: 'venues', value: stats?.venues ?? 0 },
  ]
  return numbers.filter((n) => n.value > 0)
}
