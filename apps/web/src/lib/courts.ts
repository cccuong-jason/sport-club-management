/*
 * Which game lights which court of the landing's city (ADR 0081). The city is an illustration: a court
 * stands for a sport, never for a venue, and the card says the area in words. Pure; the server draws the
 * first answer with it and the browser every next one.
 *
 * The rule: games come soonest first, and each takes the first dark court of its sport. So a court shows
 * the soonest game of its sport that has no court yet. Futsal shares football's two courts and table
 * tennis the badminton one, each with its own ball over it. Games that find no court are counted in the
 * number and reached by "see all games".
 */

/** `football-2` comes last: a phone's picture has no room for it. */
export const COURTS = [
  { id: 'football-1', sports: ['football', 'futsal'] },
  { id: 'badminton', sports: ['badminton', 'table_tennis'] },
  { id: 'basketball', sports: ['basketball'] },
  { id: 'pickleball', sports: ['pickleball'] },
  { id: 'tennis', sports: ['tennis'] },
  { id: 'volleyball', sports: ['volleyball'] },
  { id: 'football-2', sports: ['football', 'futsal'] },
] as const satisfies readonly { id: string; sports: readonly string[] }[]
export type CourtId = (typeof COURTS)[number]['id']

/** The one court that only the wide picture has. */
export const WIDE_ONLY: CourtId = 'football-2'

/** `games` soonest first. */
export function lightCourts<G extends { sport: string }>(games: readonly G[]): Map<CourtId, G> {
  const lit = new Map<CourtId, G>()
  for (const game of games) {
    const court = COURTS.find(
      ({ id, sports }) => !lit.has(id) && (sports as readonly string[]).includes(game.sport),
    )
    if (court) lit.set(court.id, game)
  }
  return lit
}
