import 'server-only'
import type { MatchCardData } from '@/components/match/data'
import { fromGame, fromOpenMatch, isTeamMatch } from '@/components/match/data'
import { actionOf, statusOf } from '@/components/match/MatchCard'
import { trustKeyOf } from '@/components/match/parts'
import { HELD_STATUS, type HeldState } from '@/components/games/JoinedAction'
import { formatDayMonth, formatTime, formatWeekday, givenName } from '@/lib/format'
import { levelKind, type DeckGame } from '@/lib/games-deck'
import { listFacts, type MapListItem } from '@/lib/games-map'
import { dayWord } from '@/lib/kickoff'
import { getLocale, getTranslations } from 'next-intl/server'
import { loadGame } from './games'
import type { GamesMapData } from './games-map'
import type { Session } from './session'

/*
 * List items as the deck's plain data (ADR 0060). The names of the other players come only from
 * the viewer's own view of a game they are in or run (loadGame, so core's buildGameView decides);
 * for every other game the data holds counts and the organiser's public name, nothing more.
 */

/** Given names of the others on court, for the games the viewer may see them in. */
async function matesOf(session: Session, ids: readonly string[]): Promise<Map<string, string[]>> {
  const views = await Promise.all(ids.map((id) => loadGame(session, id)))
  return new Map(
    views.flatMap((g) =>
      g
        ? [
            [
              g.id,
              g.places.filter((p) => p.state === 'confirmed').map((p) => givenName(p.displayName)),
            ] as const,
          ]
        : [],
    ),
  )
}

export async function toDeck(
  session: Session,
  items: readonly MapListItem[],
  data: Pick<GamesMapData, 'venues' | 'myPlaces' | 'hosting' | 'level' | 'captain'>,
  now: Date,
): Promise<DeckGame[]> {
  const [t, tGames, tDeck, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('GamesMap.deck'),
    getLocale(),
  ])
  const hosting = new Set(data.hosting)
  const inside = items.flatMap((i) => {
    if (i.kind !== 'game') return []
    const { id } = i.game.game
    const place = data.myPlaces[id]
    return hosting.has(id) || place === 'confirmed' || place === 'offered' ? [id] : []
  })
  const mates = await matesOf(session, inside)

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
    const title = isTeamMatch(d)
      ? t('titles.team_match', { host: d.hostName })
      : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
    const time = formatTime(d.startsAt, locale)
    const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
    const word = dayWord(d.startsAt, now)
    const name = `${title}, ${date} ${time}`
    const runs = hosting.has(d.id)
    const kind = levelKind(d)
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
      venue: d.venue.name || t('venueTbc'),
      trust: trustKeyOf(status),
      host: d.hostName,
      hostShort: item.kind === 'match' || item.game.game.club ? d.hostName : givenName(d.hostName),
      capacity: d.capacity,
      taken: d.slotsFilled,
      waitlisted: item.kind === 'game' ? item.game.game.waitlisted : 0,
      format: d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`),
      reliability: {
        kind: d.hostReliability.kind,
        label:
          d.hostReliability.kind === 'rate'
            ? tDeck('reliability.onTime', { percent: d.hostReliability.percent })
            : tDeck(`reliability.${d.hostReliability.kind === 'new' ? 'new' : 'neverCancelled'}`),
      },
      level: {
        kind,
        label:
          kind === 'range'
            ? d.levelMin === d.levelMax
              ? tDeck('level.one', { band: d.levelMin })
              : tDeck('level.range', { min: d.levelMin, max: d.levelMax })
            : tDeck(`level.${kind}`),
      },
      status: statusOf({ ...d, myPlace: null }, now, t),
      myPlace: d.myPlace && d.myPlace in HELD_STATUS ? (d.myPlace as HeldState) : null,
      hosting: runs,
      href: d.href ?? null,
      name,
      action: runs
        ? null
        : actionOf(d, { t, title, when: `${date} ${time}`, captain: data.captain, now, locale }),
      mates: mates.get(d.id) ?? [],
    }
  })
}
