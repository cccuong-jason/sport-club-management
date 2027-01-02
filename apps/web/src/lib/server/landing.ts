import 'server-only'
import {
  DISCOVERY_LIMITS,
  GAME_PLAYER_FORMATS,
  OpenFeedQuery,
  type GamePublic,
  type PublicStats,
} from '@scm/contract'
import { getPublicStats, searchOpenFeed } from '@scm/core'
import { unstable_cache } from 'next/cache'
import type { FinderSport } from '@/lib/finder'
import { finderDays } from '@/lib/finder-days'
import { dayWindow } from '@/lib/games-map'
import { getDb } from './db'

/** The most games a page carries: a list this long is read in one go, never scrolled through. */
const CARRIED = 60

export type OpenGames = {
  games: GamePublic[]
  /** Everything up to this start is here; later there may be more. Null when this is all. */
  until: string | null
}

/** Public games with a place left between two moments, soonest first, at most `CARRIED`. */
async function readOpen(
  sport: FinderSport | null,
  window: { from: string; to: string },
  area: string | null = null,
): Promise<OpenGames> {
  const db = await getDb()
  // One bounded read per format: the mixed feed would spend its page on match posts.
  const pages = await Promise.all(
    GAME_PLAYER_FORMATS.map((format) =>
      searchOpenFeed(
        db,
        null,
        OpenFeedQuery.parse({
          ...window,
          format,
          level: 'any',
          places: 'available',
          limit: DISCOVERY_LIMITS.pageMax,
          ...(sport && { sport }),
          ...(area && { area }),
        }),
      ),
    ),
  )
  return joinPages(
    pages.map((p) => ({
      games: p.items.flatMap((i) => (i.kind === 'game' ? [i.game.game] : [])),
      more: p.nextCursor !== null,
    })),
    CARRIED,
  )
}

/**
 * The soonest games of the days a visitor can pick, as a visitor may read them
 * (`GET /v1/discovery/feed`); of one sport when they picked one. `days` is part of the cache's key, so
 * no answer outlives its day.
 */
const openGames = unstable_cache(
  async (
    sport: FinderSport | null,
    days: [first: string, last: string],
    area: string | null,
  ): Promise<OpenGames> => {
    const [first, last] = days.map(dayWindow) as [DayWindow, DayWindow]
    // One read may span 30 days and there are 31 to pick from, so the last is read by itself.
    const reads = [await readOpen(sport, { from: first.from, to: last.from }, area)]
    if (reads[0]!.until === null) reads.push(await readOpen(sport, last, area))
    return joinPages(
      reads.map((r) => ({ games: r.games, more: r.until !== null })),
      CARRIED,
    )
  },
  ['landing-finder-games-2'],
  { revalidate: 60 },
)

/** One day by itself. */
const openGamesOn = unstable_cache(
  (sport: FinderSport | null, day: string, area: string | null) =>
    readOpen(sport, dayWindow(day), area),
  ['landing-finder-day-2'],
  { revalidate: 60 },
)

type DayWindow = ReturnType<typeof dayWindow>
const start = (g: Pick<GamePublic, 'startsAt'>) => Date.parse(g.startsAt)

/** Pages of several reads as one list, soonest first, and how far it is complete. */
export function joinPages(
  pages: readonly { games: GamePublic[]; more: boolean }[],
  max: number,
): OpenGames {
  // A read that has more is complete up to its last game; the list stops where the first one does.
  const ends = pages.flatMap((p) => (p.more && p.games.length ? [start(p.games.at(-1)!)] : []))
  const end = Math.min(...ends, Infinity)
  const all = pages
    .flatMap((p) => p.games)
    .filter((g) => start(g) <= end)
    .sort((a, b) => start(a) - start(b) || (a.id < b.id ? -1 : 1))
  const games = all.slice(0, max)
  const cut = all.length > max ? start(games.at(-1)!) : end
  return { games, until: cut === Infinity ? null : new Date(cut).toISOString() }
}

/** Still to start and still with a place, whatever the cache says. */
const stillOpen = (games: readonly GamePublic[], now: Date) =>
  games.filter(
    (g) => start(g) > now.getTime() && (g.slotState === 'open' || g.slotState === 'almost_full'),
  )

/** Games for the landing page; none when they cannot be read, so the page itself always opens. */
export async function loadLandingGames(
  now: Date,
  sport: FinderSport | null = null,
  /** A GSO code: only what stands inside that outline. */
  area: string | null = null,
): Promise<OpenGames & { failed: boolean }> {
  try {
    const days = finderDays(now)
    const { games, until } = await openGames(sport, [days[0]!, days.at(-1)!], area)
    return { games: stillOpen(games, now), until, failed: false }
  } catch (err) {
    console.error('[landing] open games', err)
    return { games: [], until: null, failed: true }
  }
}

/**
 * The days a cut list did not reach, each read by itself, because the visitor picked them. `read` has
 * those of which we carry every game; a busier one gives its soonest.
 */
export async function loadLandingDays(
  now: Date,
  sport: FinderSport | null,
  days: readonly string[],
  area: string | null = null,
): Promise<{ games: GamePublic[]; read: string[] }> {
  try {
    const each = Math.max(4, Math.floor(CARRIED / days.length))
    const found = await Promise.all(days.map((day) => openGamesOn(sport, day, area)))
    return {
      games: found.flatMap((f) => stillOpen(f.games.slice(0, each), now)),
      read: days.filter((_, i) => found[i]!.until === null && found[i]!.games.length <= each),
    }
  } catch (err) {
    console.error('[landing] games of a day', err)
    return { games: [], read: [] }
  }
}

/** The same three counts for every visitor; counted again at most every ten minutes, behind a visit. */
const publicStats = unstable_cache(async () => getPublicStats(await getDb()), ['landing-stats'], {
  revalidate: 600,
})

/** The counts of `GET /v1/stats` (ADR 0085); null when they cannot be read, and the next visit asks again. */
export async function loadLandingStats(): Promise<PublicStats | null> {
  try {
    return await publicStats()
  } catch (err) {
    console.error('[landing] numbers', err)
    return null
  }
}
