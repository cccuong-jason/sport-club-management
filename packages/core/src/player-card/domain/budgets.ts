/*
 * How often one person may send a picture for their card, and report somebody's (ADR 0076).
 * Decoding a picture is the most expensive thing a caller can ask for, and one report hides a
 * picture until somebody has looked at it. Scope and all, so that the API and the web app, which
 * calls core itself, draw on one count.
 */
export const CARD_PHOTO_BUDGET = {
  scope: 'player-card:photo',
  limit: 10,
  windowMs: 3_600_000,
} as const
export const PHOTO_REPORT_BUDGET = {
  scope: 'player-card:report',
  limit: 20,
  windowMs: 86_400_000,
} as const
