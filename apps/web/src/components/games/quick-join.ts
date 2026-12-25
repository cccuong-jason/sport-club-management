/*
 * Quick join from a per-person game card (ADR 0053, card v5): what the card expects a join to
 * give, and whether undoing it is free. Pure and isomorphic: the server card computes the
 * expectation, the client button shows it at once (optimistic) and offers undo. Core still
 * decides; the action's result code says what actually happened.
 */

/** What a join gives: a place, a waitlist place or a request to the organiser. */
export type JoinOutcome = 'confirmed' | 'waitlisted' | 'requested'

/** The outcome a join should have, from what the card knows; core has the last word. */
export function expectedOutcome(g: {
  joinMode: 'instant' | 'request'
  placesLeft: number
}): JoinOutcome {
  if (g.joinMode === 'request') return 'requested'
  return g.placesLeft > 0 ? 'confirmed' : 'waitlisted'
}

/** The outcome a successful join action reported, by its result code (`Actions.*`). */
export function outcomeOfCode(code: string): JoinOutcome {
  if (code === 'gamesJoinedWaitlist') return 'waitlisted'
  if (code === 'gamesRequested') return 'requested'
  return 'confirmed'
}

/**
 * Whether undo after a join is free: leaving a waitlist place or withdrawing a request never
 * counts, and a held place only before the leave cut-off (ADR 0053: leaving later is a late
 * leave and counts on reliability). Past the cut-off the card's button says so before the join and
 * the toast offers no undo; leaving is on the game's page, with its warning.
 */
export function undoIsFree(outcome: JoinOutcome, leaveFreeUntil: string, now: Date): boolean {
  if (outcome !== 'confirmed') return true
  return now.getTime() < Date.parse(leaveFreeUntil)
}

/** How long the toast offers undo. */
export const UNDO_MS = 10_000
