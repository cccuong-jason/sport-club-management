import 'server-only'
import { GAME_PLAYER_FORMATS, OpenFeedQuery, type GamePublic } from '@scm/contract'
import { searchOpenFeed } from '@scm/core'
import { unstable_cache } from 'next/cache'
import { forVisitor } from '@/lib/landing'
import { getDb } from './db'

const SHOWN = 4

/** The soonest public games with a place left, as anyone may read them (`GET /v1/discovery/feed`). */
const openGames = unstable_cache(
  async (): Promise<GamePublic[]> => {
    const db = await getDb()
    // One bounded read per format: the mixed feed would spend its page on match posts.
    const pages = await Promise.all(
      GAME_PLAYER_FORMATS.map((format) =>
        searchOpenFeed(
          db,
          null,
          OpenFeedQuery.parse({ format, level: 'any', places: 'available', limit: SHOWN * 2 }),
        ),
      ),
    )
    return pages
      .flatMap((p) => p.items.flatMap((i) => (i.kind === 'game' ? [forVisitor(i.game.game)] : [])))
      .filter((g) => g.slotState === 'open' || g.slotState === 'almost_full')
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
      .slice(0, SHOWN * 2)
  },
  ['landing-open-games'],
  { revalidate: 60 },
)

/** Games for the landing page; none when they cannot be read, so the page itself always opens. */
export async function loadLandingGames(now: Date): Promise<GamePublic[]> {
  try {
    return (await openGames()).filter((g) => Date.parse(g.startsAt) > now.getTime()).slice(0, SHOWN)
  } catch (err) {
    console.error('[landing] open games', err)
    return []
  }
}
