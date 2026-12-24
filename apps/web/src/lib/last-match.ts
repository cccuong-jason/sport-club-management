/*
 * What Home's tomato band says about the last match and the streak (ADR 0061). Pure, so it is
 * tested without a page.
 */

/** Balls in the streak's row, the dashed next one included; the words carry a longer streak. */
export const STREAK_SPOTS = 5

export function outcomeOf(ours: number, theirs: number): 'won' | 'drew' | 'lost' {
  return ours > theirs ? 'won' : ours < theirs ? 'lost' : 'drew'
}

/** The latest of several clubs' results. */
export function latestResult<R extends { startsAt: Date }>(results: (R | null)[]): R | null {
  return results.reduce<R | null>(
    (best, r) => (r && (!best || r.startsAt > best.startsAt) ? r : best),
    null,
  )
}

type Ratings = {
  open: boolean
  teammatesLeft: number
  rateable: { relation: 'teammate' | 'opponent' }[]
}

/** There is a teammate the player can still rate: open, with a rating left and somebody to give it. */
export function canRateTeammates(r: Ratings | null, hasCard: boolean): boolean {
  return (
    hasCard &&
    r !== null &&
    r.open &&
    r.teammatesLeft > 0 &&
    r.rateable.some((x) => x.relation === 'teammate')
  )
}
