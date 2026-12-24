import type { getTranslations } from 'next-intl/server'
import type { GamePublic } from '@scm/contract'
import { factsOf, levelOf, type MatchT } from '@/components/match/card-text'
import { fromGame } from '@/components/match/data'
import { placeOf } from '@/lib/cities'
import { districtNumber, formatDayMonth, formatTime, formatWeekday, isSport } from '@/lib/format'
import { vnDayKey } from '@/lib/games-map'
import { dayWord } from '@/lib/kickoff'
import type { GameView } from './view'

/*
 * A public game in the words the landing needs (ADR 0063), written on the server: the page sends
 * these few strings and no translation code, and nothing of a game that is not shown.
 */

type SportsT = Awaited<ReturnType<typeof getTranslations<'Sports'>>>

export function toView(
  game: GamePublic,
  { t, tSports, locale, now }: { t: MatchT; tSports: SportsT; locale: string; now: Date },
): GameView {
  const d = fromGame(game)
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const when = word ? t(`day.${word}`) : date
  const number = d.venue.district && districtNumber(d.venue.district)
  const title = d.note ?? t(`titles.${d.format}`, { host: d.hostName })
  const { city, area } = placeOf(d.venue)
  return {
    id: d.id,
    sport: d.sport,
    // Core's list has sports the older `isSport` does not name.
    sportName: isSport(d.sport) || d.sport === 'table_tennis' ? tSports(d.sport) : d.sport,
    startsAt: game.startsAt,
    day: vnDayKey(d.startsAt),
    levelMin: d.levelMin,
    levelMax: d.levelMax,
    at: d.venue.location,
    area,
    city,
    time,
    when,
    whenInside: word ? when.toLocaleLowerCase(locale) : date,
    title,
    venue: d.venue.name || t('venueTbc'),
    district: number ? t('district', { number }) : d.venue.district,
    taken: d.slotsFilled,
    capacity: game.capacity,
    asks: game.joinMode === 'request',
    level: levelOf(d, t),
    facts: factsOf(
      {
        kind: t(`formats.${d.format}`),
        fillIn: d.format === 'fill_in',
        openPositions: d.openPositions,
        hostReliability: d.hostReliability,
      },
      t,
    ),
    label: t('label', { title, when: `${date} ${time}` }),
  }
}
