import { findGames, type CityId, type Findable } from './finder'

/*
 * Which days have a game that suits (ADR 0066, 0081), for the landing's question "which day?". Pure.
 */

/** The days with a game that suits the other choices, each with the sport of its first one. */
export function daysWith(
  games: readonly Findable[],
  city: CityId | null,
  where: Parameters<typeof findGames>[2],
): Map<string, string> {
  const { fit } = findGames(games, city, { ...where, choices: { ...where.choices, days: [] } })
  const days = new Map<string, string>()
  for (const { game } of fit) if (!days.has(game.day)) days.set(game.day, game.sport)
  return days
}
