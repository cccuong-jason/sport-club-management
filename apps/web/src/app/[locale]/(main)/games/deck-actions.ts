'use server'

import { DISCOVERY_LIMITS } from '@scm/contract'
import type { DeckGame } from '@/lib/games-deck'
import { fetchBox, listFacts } from '@/lib/games-map'
import { captainOf } from '@/lib/server/games'
import { toDeck } from '@/lib/server/games-deck'
import { loadMoreItems, loadSportIds, parseBoxParam, parseFilters } from '@/lib/server/games-map'
import { requireSession } from '@/lib/server/session'

/**
 * Later games of one sport (null: any sport, at one place) for the Games deck (ADR 0060): the same open search as the page, from
 * a kick-off on, in the box the page searched or around one place. `until` is how far the answer
 * is complete; null when nothing comes after it. A bad input gives an empty answer.
 */
export async function moreGamesAction(q: {
  box: string
  sport: string | null
  day: string | null
  for: string | null
  from: string | null
  level?: number | null
}): Promise<{ games: DeckGame[]; until: string | null }> {
  const session = await requireSession()
  const now = new Date()
  const box = parseBoxParam(String(q.box))
  const from = q.from ? new Date(String(q.from)) : now
  if (!box || Number.isNaN(from.getTime())) return { games: [], until: null }
  const filters = parseFilters(
    { sport: q.sport ?? undefined, day: q.day, for: q.for, level: String(q.level) },
    await loadSportIds(),
    now,
    captainOf(session) !== null,
  )
  if (q.sport !== null && !filters.sport) return { games: [], until: null }
  const page = await loadMoreItems(
    session,
    fetchBox(box, DISCOVERY_LIMITS.matchMaxBoxDeg, 0),
    filters,
    from < now ? now : from,
  )
  const last = page.items.at(-1)
  return {
    games: await toDeck(page.items, page, now),
    until: page.more && last ? listFacts(last).startsAt : null,
  }
}
