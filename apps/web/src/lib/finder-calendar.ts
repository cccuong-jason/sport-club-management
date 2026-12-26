import { findGames, type CityId, type Findable } from './finder'

/*
 * The landing's calendar (ADR 0066): its months as weeks, and which days have a game that suits. Pure,
 * and apart from `finder.ts`: it is loaded with the calendar, not with the page.
 */

/** A month as whole weeks, Monday first; null where another month's day would stand. */
export function weeksOf(month: string): (string | null)[][] {
  const first = new Date(`${month}-01T00:00:00Z`)
  const [year, index] = [first.getUTCFullYear(), first.getUTCMonth()]
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate()
  const before = (first.getUTCDay() + 6) % 7
  return Array.from({ length: Math.ceil((before + length) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, i) => {
      const day = week * 7 + i - before + 1
      return day < 1 || day > length ? null : `${month}-${String(day).padStart(2, '0')}`
    }),
  )
}

/** The days with a game that suits the other choices, each with the sport of its first one. */
export function daysWith(
  games: readonly Findable[],
  city: CityId,
  where: Parameters<typeof findGames>[2],
): Map<string, string> {
  const { fit } = findGames(games, city, { ...where, choices: { ...where.choices, days: [] } })
  const days = new Map<string, string>()
  for (const { game } of fit) if (!days.has(game.day)) days.set(game.day, game.sport)
  return days
}
