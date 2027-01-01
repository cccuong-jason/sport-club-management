'use server'

import { PlayedGamesQuery } from '@scm/contract'
import { listPlayedGames } from '@scm/core'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { GameRow } from '@/components/play/GameRow'
import { Link } from '@/i18n/routing'
import { formatDate, formatDayMonth, formatTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { vnDayKey, weekdayKey } from '@/lib/week'

/**
 * The caller's own games in one ward (ADR 0077). A server action, so the ward is in no address, history
 * or access log: wards say where a person lives.
 */
export async function playedGamesAction(
  ward: string,
): Promise<{ rows: ReactNode; count: number; more: boolean } | null> {
  const session = await requireSession()
  const query = PlayedGamesQuery.safeParse({ ward })
  if (!query.success) return null
  const [list, locale, t, tRow, tDay, tSports] = await Promise.all([
    listPlayedGames(await getDb(), { userId: session.userId }, query.data),
    getLocale(),
    getTranslations('MyMap'),
    getTranslations('Games.schedule.row'),
    getTranslations('Calendar.weekdays'),
    getTranslations('Sports'),
  ])
  // Drawn here: the rows' code would cost the page more than the rows.
  const year = vnDayKey(new Date()).slice(0, 4)
  const rows = list.items.map((g) => {
    const at = new Date(g.startsAt)
    const club = session.memberships.find((m) => m.clubId === g.clubId)?.clubName
    const sport = tSports.has(g.sport as 'football') ? tSports(g.sport as 'football') : g.sport
    return (
      <GameRow
        key={`${g.kind}:${g.id}`}
        sport={g.sport}
        sportName={sport}
        time={formatTime(at, locale)}
        // The year only where it is another one: a list can go back for years.
        day={
          vnDayKey(at).startsWith(year)
            ? `${tDay(weekdayKey(at))} ${formatDayMonth(at, locale)}`
            : formatDate(at, locale)
        }
        title={g.venueName}
        kind={g.kind === 'match' ? tRow('match') : t('game')}
        // Read out already as the row's sport.
        place={club ? t('playedFor', { club }) : <span aria-hidden>{sport}</span>}
        // A game people joined one by one has a page; a club match has none here.
        wrap={(row) =>
          g.kind === 'game' ? (
            <Link href={`/games/${g.id}`} className="game-row">
              {row}
            </Link>
          ) : (
            <div className="game-row">{row}</div>
          )
        }
      />
    )
  })
  return { rows, count: rows.length, more: list.more }
}
