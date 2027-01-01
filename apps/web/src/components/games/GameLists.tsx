import type { ReactNode } from 'react'
import { useLocale, useTranslations, type Messages } from 'next-intl'
import { GameRow } from '@/components/game/GameRow'
import { OpenGame } from '@/components/game/OpenGame'
import { PlayerShirts } from '@/components/game/PlayerShirts'
import { Icon } from '@/components/icons/Icon'
import { Distance } from '@/components/match/Distance'
import { Status, type StatusTone } from '@/components/play/Status'
import { ClubLink } from '@/components/shell/ClubLink'
import { Link } from '@/i18n/routing'
import { agendaGroup, idOf, isLive, isOver, placesOf, sportOf, startOf } from '@/lib/agenda'
import { SHOW_DEPOSIT } from '@/lib/features'
import { formatDayMonth, formatTime, formatWeekdayName } from '@/lib/format'
import { formatVnd } from '@/lib/money'
import type { AgendaItem } from '@/lib/server/player'
import { directionsUrl, vnDayKey } from '@/lib/week'
import { ScheduleAnswer } from './ScheduleAnswer'

/** With deposits hidden (`SHOW_DEPOSIT`), a match waiting for its deposit reads as accepted. */
export function matchStatusKey(status: string) {
  return `matchStatus.${!SHOW_DEPOSIT && status === 'pending_deposit' ? 'accepted' : status}` as `matchStatus.${keyof Messages['Games']['matchStatus']}`
}

/** The schedule's address with one of its games open; the day's panel is scrolled to. */
export const openHref = (i: AgendaItem) => `/games/mine?d=${vnDayKey(i.startsAt)}&g=${idOf(i)}#day`

/** An item of the schedule in words, the same in its cell, its row and its panel. */
export function useAgendaWords() {
  const t = useTranslations('Games')
  const tRow = useTranslations('Games.schedule.row')
  const tMatch = useTranslations('Match')
  const tSports = useTranslations('Sports')
  const locale = useLocale()

  /** How it stands, when it is not simply agreed; what was open about a game that is over is not said. */
  const stateOf = (i: AgendaItem, now: Date): { tone: StatusTone; text: string } | null => {
    const group = agendaGroup(i)
    if (group === 'cancelled') return { tone: 'off', text: t('schedule.state.cancelled') }
    if (i.kind === 'game' && i.owed > 0)
      return { tone: 'todo', text: t('schedule.state.owed', { amount: formatVnd(i.owed) }) }
    if (group === 'away') return { tone: 'off', text: t('schedule.state.away') }
    if (group === 'accepted' || isOver(i, now)) return null
    if (group === 'answer')
      return { tone: 'wait', text: t(`schedule.state.${i.kind === 'game' ? 'offer' : 'answer'}`) }
    return {
      tone: 'wait',
      text:
        i.kind === 'event'
          ? t(`schedule.state.${i.myRsvp === 'maybe' ? 'maybe' : 'late'}`)
          : i.kind === 'game'
            ? t(`schedule.state.${i.place === 'requested' ? 'requested' : 'waitlisted'}`)
            : i.opponent
              ? t(matchStatusKey(i.status))
              : t('schedule.state.opponent'),
    }
  }

  return {
    stateOf,
    title: (i: AgendaItem) => {
      if (i.kind === 'event') return i.title
      if (i.kind === 'game') return i.note ?? tMatch(`titles.${i.format}`, { host: i.hostName })
      const club = i.clubName ?? ''
      return i.opponent
        ? tRow('versus', { club, opponent: i.opponent })
        : tRow('noOpponent', { club })
    },
    /** Empty for a club's event without an hour. */
    time: (i: AgendaItem) =>
      i.kind === 'event' && !i.startTime ? '' : formatTime(startOf(i), locale),
    date: (i: AgendaItem) =>
      `${formatWeekdayName(i.startsAt, locale)} ${formatDayMonth(i.startsAt, locale)}`,
    place: (i: AgendaItem) => (i.kind === 'event' ? i.location : i.venue) ?? tMatch('venueTbc'),
    sportName: (i: AgendaItem) => {
      const sport = sportOf(i) as Parameters<typeof tSports>[0]
      return tSports.has(sport) ? tSports(sport) : sport
    },
  }
}

/** The opened game of the schedule: the first of its day, or the one that was pressed. */
export function OpenItem({
  item,
  activeClubId,
  now,
}: {
  item: AgendaItem
  activeClubId: string | null
  /** Server clock, for what is over. */
  now: Date
}) {
  const t = useTranslations('GameParts')
  const tMatch = useTranslations('Match')
  const tNext = useTranslations('Home.next')
  const locale = useLocale()
  const words = useAgendaWords()
  const title = words.title(item)
  const over = isOver(item, now)
  const location = item.kind === 'event' ? null : item.venueLocation
  const places = placesOf(item)
  const waits = agendaGroup(item) === 'answer' && !over
  const goes = agendaGroup(item) === 'accepted' && !over
  const until = waits && item.kind === 'game' ? item.offerUntil : null
  const state = words.stateOf(item, now)
  return (
    <OpenGame
      className="panel"
      heading="h2"
      sport={sportOf(item)}
      sportName={words.sportName(item)}
      time={words.time(item)}
      date={words.date(item)}
      off={over || !isLive(item)}
      eager
      title={<PageLink item={item} title={title} activeClubId={activeClubId} />}
      place={words.place(item)}
      distance={location && <Distance {...location} separator=", " />}
      shirts={
        places && (
          <PlayerShirts
            {...places}
            label={tMatch('card.places', { taken: places.taken, capacity: places.capacity })}
          />
        )
      }
      count={places && `${places.taken}/${places.capacity}`}
      note={
        until ? (
          <Status tone="wait">
            {t('heldUntil', {
              time:
                vnDayKey(until) === vnDayKey(now)
                  ? formatTime(until, locale)
                  : `${formatTime(until, locale)} ${formatDayMonth(until, locale)}`,
            })}
          </Status>
        ) : waits ? (
          <Status tone="wait">{t('waiting')}</Status>
        ) : (
          state && (
            <Status tone={state.tone} icon={state.tone === 'todo' ? 'wallet' : undefined}>
              {state.text}
            </Status>
          )
        )
      }
    >
      {waits ? (
        <Answer item={item} title={title} activeClubId={activeClubId} main />
      ) : (
        goes &&
        location && (
          <a
            href={directionsUrl(location)}
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary"
          >
            <Icon name="directions" />
            {tNext('directions')}
          </a>
        )
      )}
    </OpenGame>
  )
}

/** Events open their page (switching club if needed), games theirs (ADR 0053); matches have none yet. */
function PageLink({
  item,
  title,
  activeClubId,
}: {
  item: AgendaItem
  title: string
  activeClubId: string | null
}) {
  const words = (
    <>
      <span>{title}</span>
      <Icon name="right" upright />
    </>
  )
  if (item.kind === 'match') return title
  return item.kind === 'game' || !item.clubId ? (
    <Link href={item.href} className="schedule-page">
      {words}
    </Link>
  ) : (
    <ClubLink
      clubId={item.clubId}
      activeClubId={activeClubId}
      href={item.href}
      className="schedule-page"
    >
      {words}
    </ClubLink>
  )
}

/** Games of the schedule as rows: pressing one opens it in the day's panel; one that waits has its button. */
export function AgendaList({
  items,
  now,
  sameDay = false,
}: {
  items: AgendaItem[]
  now: Date
  /** Under the open day, whose date is said once: the sport stands beside the hour instead. */
  sameDay?: boolean
}) {
  const t = useTranslations('GameParts')
  const tAnswer = useTranslations('Games.answer')
  const words = useAgendaWords()
  return (
    <ul className="panel game-list">
      {items.map((item) => {
        const title = words.title(item)
        const waits = agendaGroup(item) === 'answer' && !isOver(item, now)
        const state = waits ? null : words.stateOf(item, now)
        return (
          <GameRow
            key={item.key}
            sport={sportOf(item)}
            sportName={sameDay ? '' : words.sportName(item)}
            time={words.time(item)}
            date={sameDay ? words.sportName(item) : words.date(item)}
            title={title}
            place={words.place(item)}
            note={state?.text}
            off={isOver(item, now) || !isLive(item)}
            waiting={waits ? t('waiting') : undefined}
            press={(row: ReactNode) => (
              <Link href={openHref(item)} className="game-press">
                {row}
              </Link>
            )}
            action={
              waits &&
              (item.kind === 'game' ? (
                <ScheduleAnswer kind="place" id={idOf(item)} title={title} main={false} />
              ) : (
                // Coming or not are two buttons: they stand in the panel.
                <Link href={openHref(item)} className="btn btn-secondary btn-small">
                  {tAnswer('open')}
                  <span className="sr-only">: {title}</span>
                </Link>
              ))
            }
          />
        )
      })}
    </ul>
  )
}

/** What the open game can be answered with, here or where the answer is given. */
function Answer({
  item,
  title,
  activeClubId,
  main,
}: {
  item: AgendaItem
  title: string
  activeClubId: string | null
  main: boolean
}) {
  const t = useTranslations('Games.answer')
  if (item.kind === 'match')
    return (
      item.attendance && (
        <ScheduleAnswer
          kind="match"
          clubId={item.attendance.clubId}
          id={item.attendance.matchId}
          title={title}
          main={main}
        />
      )
    )
  if (item.kind === 'game' || item.clubId === activeClubId)
    return (
      <ScheduleAnswer
        kind={item.kind === 'game' ? 'place' : 'event'}
        id={idOf(item)}
        title={title}
        main={main}
      />
    )
  // An event is answered inside its own club: go there, which makes it the active one.
  return (
    <ClubLink
      clubId={item.clubId!}
      activeClubId={activeClubId}
      href={item.href}
      className="btn btn-primary"
    >
      {t('open')}
      <span className="sr-only">: {title}</span>
    </ClubLink>
  )
}
