import type { getTranslations } from 'next-intl/server'
import { PROVINCE_CODES, type GamePublic } from '@scm/contract'
import type { MatchT } from '@/components/match/card-text'
import { placeOf } from '@/lib/cities'
import { districtNumber, formatDayMonth, formatTime, formatWeekday, isSport } from '@/lib/format'
import { vnDayKey } from '@/lib/games-map'
import { dayWord } from '@/lib/kickoff'
import type { GameView, Placed } from './view'

/*
 * A public game in the words the landing needs (ADR 0063, 0081), written on the server: the page sends
 * these few strings and no translation code. Who opened it and what they wrote stay out.
 */

/** Without a position, the province is the one its address names. */
const provinceOfName = (...names: (string | null)[]) =>
  Object.entries(PROVINCE_CODES).find(([id]) => names.includes(id))?.[1] ?? null

type SportsT = Awaited<ReturnType<typeof getTranslations<'Sports'>>>

export function toView(
  game: GamePublic,
  { t, tSports, locale, now }: { t: MatchT; tSports: SportsT; locale: string; now: Date },
  /** Its ward, from the outlines. */
  placed?: Placed,
): GameView {
  const { venue, sport } = game
  const startsAt = new Date(game.startsAt)
  const word = dayWord(startsAt, now)
  const number = venue.district && districtNumber(venue.district)
  const { city, area } = placeOf(venue)
  return {
    id: game.id,
    sport,
    // Core's list has sports the older `isSport` does not name.
    sportName: isSport(sport) || sport === 'table_tennis' ? tSports(sport) : sport,
    startsAt: game.startsAt,
    day: vnDayKey(startsAt),
    levelMin: game.levelMin,
    levelMax: game.levelMax,
    at: venue.location,
    area,
    city,
    ward: placed?.ward ?? null,
    province: placed?.province ?? provinceOfName(city, area),
    place: placed?.place ?? null,
    time: formatTime(startsAt, locale),
    when: word
      ? t(`day.${word}`)
      : `${formatWeekday(startsAt, locale)} ${formatDayMonth(startsAt, locale)}`,
    district: number ? t('district', { number }) : venue.district,
    left: game.placesLeft,
    asks: game.joinMode === 'request',
  }
}
