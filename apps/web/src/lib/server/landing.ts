import 'server-only'
import {
  DISCOVERY_LIMITS,
  GAME_PLAYER_FORMATS,
  OpenFeedQuery,
  type GamePublic,
} from '@scm/contract'
import { searchOpenFeed } from '@scm/core'
import { unstable_cache } from 'next/cache'
import type { FinderSport } from '@/lib/finder'
import { forVisitor } from '@/lib/landing'
import { getDb } from './db'

/** The most games a page carries: a list this long is read in one go, never scrolled through. */
const CARRIED = 60

export type OpenGames = {
  games: GamePublic[]
  /** Everything up to this start is here; later there may be more. Null when this is all. */
  until: string | null
}

/**
 * The soonest public games with a place left in the next two weeks, as anyone may read them
 * (`GET /v1/discovery/feed`); of one sport when the visitor picked one.
 */
const openGames = unstable_cache(
  async (sport: FinderSport | null): Promise<OpenGames> => {
    const db = await getDb()
    // One bounded read per format: the mixed feed would spend its page on match posts.
    const pages = await Promise.all(
      GAME_PLAYER_FORMATS.map((format) =>
        searchOpenFeed(
          db,
          null,
          OpenFeedQuery.parse({
            format,
            level: 'any',
            places: 'available',
            limit: DISCOVERY_LIMITS.pageMax,
            ...(sport && { sport }),
          }),
        ),
      ),
    )
    return joinPages(
      pages.map((p) => ({
        games: p.items.flatMap((i) => (i.kind === 'game' ? [forVisitor(i.game.game)] : [])),
        more: p.nextCursor !== null,
      })),
      CARRIED,
    )
  },
  ['landing-finder-games'],
  { revalidate: 60 },
)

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

/** Games for the landing page; none when they cannot be read, so the page itself always opens. */
export async function loadLandingGames(
  now: Date,
  sport: FinderSport | null = null,
): Promise<OpenGames & { failed: boolean }> {
  try {
    const { games, until } = await openGames(sport)
    return {
      games: games.filter(
        (g) =>
          start(g) > now.getTime() && (g.slotState === 'open' || g.slotState === 'almost_full'),
      ),
      until,
      failed: false,
    }
  } catch (err) {
    console.error('[landing] open games', err)
    return { games: [], until: null, failed: true }
  }
}
