'use server'

import { PlayedGamesQuery } from '@scm/contract'
import { listPlayedGames } from '@scm/core'
import { getLocale, getTranslations } from 'next-intl/server'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'

export type PlayedRow = {
  key: string
  sport: string
  sportName: string
  venue: string
  date: string
  /** The page of a game people joined one by one; a club match has none here. */
  href: string | null
}

/**
 * The caller's own games in one ward (ADR 0077). A server action, so the ward is in no address, history
 * or access log: wards say where a person lives.
 */
export async function playedGamesAction(
  ward: string,
): Promise<{ rows: PlayedRow[]; more: boolean } | null> {
  const session = await requireSession()
  const query = PlayedGamesQuery.safeParse({ ward })
  if (!query.success) return null
  const [list, locale, t] = await Promise.all([
    listPlayedGames(await getDb(), { userId: session.userId }, query.data),
    getLocale(),
    getTranslations('Sports'),
  ])
  return {
    rows: list.items.map((g) => ({
      key: `${g.kind}:${g.id}`,
      sport: g.sport,
      sportName: t.has(g.sport as 'football') ? t(g.sport as 'football') : g.sport,
      venue: g.venueName,
      date: formatDate(g.startsAt, locale, { weekday: true }),
      href: g.kind === 'game' ? `/games/${g.id}` : null,
    })),
    more: list.more,
  }
}
