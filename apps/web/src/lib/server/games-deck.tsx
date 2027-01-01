import 'server-only'
import { getLocale, getTranslations } from 'next-intl/server'
import {
  fromGame,
  fromOpenMatch,
  hasPlace,
  isTeamMatch,
  type MatchCardData,
} from '@/components/match/data'
import { MatchAction, MatchOpenGame, stateText } from '@/components/match/MatchCard'
import { formatDayMonth, formatTime, formatWeekdayName } from '@/lib/format'
import type { DeckGame } from '@/lib/games-deck'
import { listFacts, type MapListItem } from '@/lib/games-map'
import { HELD_STATUS as HELD, type HeldState as Held } from '@/components/games/JoinedAction'
import type { GamesMapData } from './games-map'

/*
 * List items for Find a game: the words of a row as plain data, and the opened game, already drawn. They
 * hold the number of places taken and the organiser's public name; nobody else's.
 */
export async function toDeck(
  items: readonly MapListItem[],
  data: Pick<GamesMapData, 'venues' | 'myPlaces' | 'hosting' | 'level' | 'captain'>,
  now: Date,
): Promise<DeckGame[]> {
  const [t, tMap, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('GamesMap'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const hosting = new Set(data.hosting)
  return items.map((item): DeckGame => {
    const { venue } = listFacts(item)
    const status = venue.venueId ? (data.venues[venue.venueId] ?? null) : null
    const d: MatchCardData =
      item.kind === 'match'
        ? fromOpenMatch(item.match, status)
        : fromGame(item.game.game, {
            venueStatus: status,
            level: data.level,
            myPlace: data.myPlaces[item.game.game.id] ?? null,
          })
    const time = formatTime(d.startsAt, locale)
    const date = `${formatWeekdayName(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
    const title = isTeamMatch(d)
      ? t('titles.team_match', { host: d.hostName })
      : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
    // A game the viewer runs has nothing to join.
    const shown = { d, now, captain: data.captain, withAction: !hosting.has(d.id) }
    const sport = d.sport as Parameters<typeof tSports>[0]
    return {
      id: d.id,
      kind: item.kind,
      sport: d.sport,
      sportName: tSports.has(sport) ? tSports(sport) : d.sport,
      venueId: venue.venueId,
      at: venue.location && { lat: venue.location.lat, lng: venue.location.lng },
      startsAt: d.startsAt.toISOString(),
      time,
      date,
      title,
      left:
        d.myPlace && d.myPlace in HELD ? t(`status.${HELD[d.myPlace as Held]}`) : stateText(d, t),
      free: hasPlace(d),
      waiting: d.myPlace === 'offered' ? t('status.offered') : undefined,
      amenities: (item.kind === 'match' ? item.match.post : item.game.game).amenities,
      plain: {
        name: `${title}, ${date} ${time}`,
        venue: d.venue.name || t('venueTbc'),
        href: d.href ?? null,
      },
      open: (
        <MatchOpenGame
          {...shown}
          way={
            venue.location && (
              // Works once the map is there (GamesMapShell listens); without it the pitch's name is enough.
              <button type="button" data-trip={d.id} className="btn btn-secondary">
                {tMap('trip.open')}
              </button>
            )
          }
        />
      ),
      action: <MatchAction {...shown} />,
    }
  })
}
