/*
 * When the seed's games are played. A game whose day a test relies on has a Vietnam day and hour, never
 * "N hours from now": two such games met on one day, or one filled an evening, at some hours of the day only.
 * tests/seed-times.test.ts checks every half hour of a day.
 */
const HOUR = 3_600_000
const HALF_HOUR = HOUR / 2
const VIETNAM = 7 * HOUR

/** A whole hour in Vietnam time, `days` Vietnam days from today (19 = 19:00). */
export function vnHour(now: number, days: number, hour: number): Date {
  const local = new Date(now + VIETNAM)
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days)
  return new Date(day + hour * HOUR - VIETNAM)
}

/** The Vietnam day `days` from today, "2027-01-09". */
export const vnDay = (now: number, days: number): string =>
  new Date(vnHour(now, days, 0).getTime() + VIETNAM).toISOString().slice(0, 10)

/** The club's training: after the seven days of Home, so its week stays as the games make it. */
export const TRAINING_IN_DAYS = 8

/** The next half hour at least `hours` away: only for what must be close, such as a cut-off. */
export const inHours = (now: number, hours: number): Date =>
  new Date(Math.ceil((now + hours * HOUR) / HALF_HOUR) * HALF_HOUR)

/** [days from today, hour]. All at least a day away, so no leave cut-off has passed. */
export const GAME_TIMES = {
  full: [2, 7],
  moveUp: [2, 9],
  both: [2, 11],
  heldLocked: [2, 17],
  open: [2, 20],
  free: [3, 8],
  locked: [3, 19],
  unlisted: [3, 20],
  riverside: [4, 8],
  cancelled: [4, 19],
  // The admin's: in the morning, so the last evening of their week stays free.
  request: [6, 9],
} as const satisfies Record<string, readonly [days: number, hour: number]>

/** Today or tomorrow: a few hours away, inside its leave cut-off. */
export const ALMOST_IN_HOURS = 9

/** Mai's own games. Each stands alone on its day, so each has a cell of its own in the month. */
export const MAI_GAMES = ['moveUp', 'unlisted', 'cancelled', 'request'] as const
