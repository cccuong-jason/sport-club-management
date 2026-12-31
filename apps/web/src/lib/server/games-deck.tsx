import 'server-only'
import { getLocale, getTranslations } from 'next-intl/server'
import { fromGame, fromOpenMatch, isTeamMatch, type MatchCardData } from '@/components/match/data'
import { MatchAction, MatchCourtCard } from '@/components/match/MatchCard'
import { formatDayMonth, formatTime, formatWeekday, givenName } from '@/lib/format'
import type { DeckGame } from '@/lib/games-deck'
import { listFacts, type MapListItem } from '@/lib/games-map'
import { dayWord } from '@/lib/kickoff'
import type { GamesMapData } from './games-map'

/*
 * List items for the Games page (ADR 0060): what the rail and the stack need as plain data, and
 * the shared card, already drawn. They hold the number of places taken and the organiser's public
 * name; nobody else's.
 */
export async function toDeck(
  items: readonly MapListItem[],
  data: Pick<GamesMapData, 'venues' | 'myPlaces' | 'hosting' | 'level' | 'captain'>,
  now: Date,
): Promise<DeckGame[]> {
  const [t, tRow, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games.schedule.row'),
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
    const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
    const word = dayWord(d.startsAt, now)
    const title = isTeamMatch(d)
      ? t('titles.team_match', { host: d.hostName })
      : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
    // A game the viewer runs has nothing to join.
    const shown = { d, now, captain: data.captain, withAction: !hosting.has(d.id) }
    const team = item.kind === 'match' || item.game.game.club !== null
    return {
      id: d.id,
      kind: item.kind,
      sport: d.sport,
      venueId: venue.venueId,
      at: venue.location && { lat: venue.location.lat, lng: venue.location.lng },
      startsAt: d.startsAt.toISOString(),
      time,
      day: word ? t(`day.${word}`) : date,
      today: word === 'today' || word === 'tonight',
      host: d.hostName,
      hostShort: team ? d.hostName : givenName(d.hostName),
      capacity: isTeamMatch(d) ? null : d.capacity,
      taken: d.slotsFilled,
      amenities: (item.kind === 'match' ? item.match.post : item.game.game).amenities,
      plain: {
        name: `${title}, ${date} ${time}`,
        venue: d.venue.name || t('venueTbc'),
        href: d.href ?? null,
      },
      row: { kind: tRow(`kinds.${d.format}`), until: formatTime(d.endsAt, locale) },
      card: <MatchCourtCard {...shown} />,
      action: <MatchAction {...shown} />,
    }
  })
}
