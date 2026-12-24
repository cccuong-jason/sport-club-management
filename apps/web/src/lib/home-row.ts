/*
 * Home's row of games (ADR 0059): the chosen day's games with a place the player can take, and
 * the ones they already hold a place in. A short row is filled up with other days' games that
 * have a place; full games are on the Games page. Pure, so it is tested without a page.
 */

const SHOWN = 8
/** A desktop row. */
const ROW = 4

export type RowGame = {
  day: string
  /** The viewer already holds a place in it. */
  held: boolean
  /** There is a place the viewer can take now. */
  open: boolean
}

export type HomeRow<G> = {
  list: G[]
  /** `week`: with other days' games; `open`: places on this day; `day`: no place left to claim. */
  heading: 'week' | 'open' | 'day'
  /** The day has games, and every one the viewer is not in is full. */
  full: boolean
}

/**
 * The day Home opens on: today while the viewer has something on (cancelled items do not count)
 * or can join a game; else the nearest day with a game to join, so the row and the map are not
 * empty; else today. It only reads what the page was given, so server and browser agree.
 */
export function openingDay(
  days: { key: string; own: { cancelled: boolean }[] }[],
  games: RowGame[],
): string {
  const today = days[0]!
  if (today.own.some((o) => !o.cancelled)) return today.key
  const joinable = (key: string) => games.some((g) => g.day === key && g.open && !g.held)
  return (days.find((d) => joinable(d.key)) ?? today).key
}

/** `games` in the order they are played. */
export function homeRow<G extends RowGame>(games: G[], day: string): HomeRow<G> {
  const today = games.filter((g) => g.day === day)
  const own = today.filter((g) => g.held || g.open)
  const others = games.filter((g) => g.day !== day && g.open && !g.held)
  // The days after it first, then the ones before. A day without any game stays empty and says so.
  const fill = new Set(
    today.length === 0
      ? []
      : [
          ...others.filter((g) => g.day > day),
          ...others.filter((g) => g.day < day).reverse(),
        ].slice(0, Math.max(0, ROW - own.length)),
  )
  return {
    list: [...own.slice(0, SHOWN), ...games.filter((g) => fill.has(g))],
    heading: fill.size > 0 ? 'week' : own.some((g) => g.open && !g.held) ? 'open' : 'day',
    full: today.length > 0 && own.length === 0,
  }
}
