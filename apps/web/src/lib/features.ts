/**
 * Switches for parts of the UI the owner has put on hold. Each hides a display only: the data,
 * core and the API keep working, so switching one back on is this file alone.
 */

/**
 * Deposits (ADR 0026): hidden from every screen for now (owner decision, 21 Dec 2026): the
 * "deposit" / "no deposit" line on match cards and popups, "deposit paid", and the
 * "waiting for deposit" status, which reads as accepted instead.
 */
export const SHOW_DEPOSIT = false
