/**
 * Switches for parts of the UI the owner has put on hold. Each hides a display only: the data,
 * core and the API keep working, so switching one back on is this file alone.
 */

/**
 * Deposits (ADR 0026): hidden from every screen for now (owner decision, 21 Dec 2026): the
 * "deposit" / "no deposit" line on match cards and popups, "deposit paid", and the
 * "waiting for deposit" status, which reads as accepted instead. One exception, whatever this
 * says: the confirm step of taking a match names the deposit, because the captain commits to it.
 */
export const SHOW_DEPOSIT = false

/**
 * Where a player posts a game for a day ("YYYY-MM-DD"). The app has no page for it yet (it comes
 * with the games web part, ADR 0053), so "post a game for this day" stays out of Home: null.
 */
export function postGameHref(_day: string): string | null {
  return null
}
