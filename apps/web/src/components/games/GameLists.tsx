import type { ReactNode } from 'react'
import { useLocale, useTranslations, type Messages } from 'next-intl'
import { GameRow } from '@/components/play/GameRow'
import { Status } from '@/components/play/Status'
import { ClubLink } from '@/components/shell/ClubLink'
import { Link } from '@/i18n/routing'
import { agendaGroup, isCancelled } from '@/lib/agenda'
import { SHOW_DEPOSIT } from '@/lib/features'
import { formatDayMonth, formatTime } from '@/lib/format'
import { formatVnd } from '@/lib/money'
import type { AgendaItem } from '@/lib/server/player'
import { dayStart, shiftDay, vnDayKey, weekdayKey } from '@/lib/week'
import { ScheduleAnswer } from './ScheduleAnswer'

/** With deposits hidden (`SHOW_DEPOSIT`), a match waiting for its deposit reads as accepted. */
export function matchStatusKey(status: string) {
  return `matchStatus.${!SHOW_DEPOSIT && status === 'pending_deposit' ? 'accepted' : status}` as `matchStatus.${keyof Messages['Games']['matchStatus']}`
}

/** Events open their page (switching club if needed), games theirs (ADR 0053); matches have none yet. */
function RowLink({
  item,
  activeClubId,
  children,
}: {
  item: AgendaItem
  activeClubId: string | null
  children: ReactNode
}) {
  if (item.kind === 'game')
    return (
      <Link href={item.href} className="game-row">
        {children}
      </Link>
    )
  if (item.kind !== 'event' || !item.clubId) return <div className="game-row">{children}</div>
  return (
    <ClubLink
      clubId={item.clubId}
      activeClubId={activeClubId}
      href={item.href}
      className="game-row"
    >
      {children}
    </ClubLink>
  )
}

/** How it stands for the viewer: icon and words, in the colour of what there is to do. */
function StateOf({ item, now }: { item: AgendaItem; now: Date }) {
  const t = useTranslations('Games')
  const group = agendaGroup(item)
  if (group === 'cancelled') return <Status tone="off">{t('schedule.state.cancelled')}</Status>
  if (item.kind === 'game' && item.owed > 0)
    return (
      <Status tone="todo" icon="wallet">
        {t('schedule.state.owed', { amount: formatVnd(item.owed) })}
      </Status>
    )
  if (group === 'away') return <Status tone="off">{t('schedule.state.away')}</Status>
  // What was agreed or open about a game that is over says nothing any more.
  if ((item.endsAt ?? dayStart(shiftDay(vnDayKey(item.startsAt), 1))) < now) return null
  if (group === 'answer')
    return (
      <Status tone="wait">
        {t(`schedule.state.${item.kind === 'game' ? 'offer' : 'answer'}`)}
      </Status>
    )
  if (group === 'accepted')
    return (
      <Status tone="ok">
        {t(
          `schedule.state.${
            item.kind === 'game'
              ? item.place === null
                ? 'own'
                : 'place'
              : item.kind === 'event' || item.attendance?.mine === 'going'
                ? 'going'
                : 'settled'
          }`,
        )}
      </Status>
    )
  return (
    <Status tone="wait">
      {item.kind === 'event'
        ? t(`schedule.state.${item.myRsvp === 'maybe' ? 'maybe' : 'late'}`)
        : item.kind === 'game'
          ? t(`schedule.state.${item.place === 'requested' ? 'requested' : 'waitlisted'}`)
          : item.opponent
            ? t(matchStatusKey(item.status))
            : t('schedule.state.opponent')}
    </Status>
  )
}

/**
 * Rows of the schedule in a panel. With `answer` they hold days of their own and each has its two
 * buttons under it, the first row the page's main ones.
 */
export function AgendaList({
  items,
  activeClubId,
  now,
  answer = false,
  main = true,
}: {
  items: AgendaItem[]
  activeClubId: string | null
  /** Server clock, for what is over. */
  now: Date
  answer?: boolean
  /** The first row's buttons are the page's main ones. */
  main?: boolean
}) {
  const t = useTranslations('Games')
  const tRow = useTranslations('Games.schedule.row')
  const tSports = useTranslations('Sports')
  const tDay = useTranslations('Calendar.weekdays')
  const locale = useLocale()

  const titleOf = (i: AgendaItem) => {
    if (i.kind === 'event') return i.title
    if (i.kind === 'game') return tRow('gameOf', { host: i.hostName })
    const club = i.clubName ?? ''
    return i.opponent
      ? tRow('versus', { club, opponent: i.opponent })
      : tRow('noOpponent', { club })
  }
  const kindOf = (i: AgendaItem) => {
    if (i.kind === 'event') return tRow(`event.${i.eventType}`, { club: i.clubName ?? '' })
    if (i.kind === 'match') return tRow('match')
    const kind = tRow(`kinds.${i.format}`)
    return i.position ? tRow('you', { kind, position: tRow(`positions.${i.position}`) }) : kind
  }

  return (
    <ul className="game-rows">
      {items.map((item, at) => {
        const sport = item.kind === 'match' ? item.matchSport : item.sport
        const title = titleOf(item)
        const place = (item.kind === 'event' ? item.location : item.venue) ?? tRow('noVenue')
        return (
          <GameRow
            key={item.key}
            sport={sport}
            sportName={
              tSports.has(sport as Parameters<typeof tSports>[0])
                ? tSports(sport as Parameters<typeof tSports>[0])
                : sport
            }
            time={
              (item.kind === 'event' ? item.startTime : formatTime(item.startsAt, locale)) ?? ''
            }
            day={
              answer
                ? `${tDay(weekdayKey(item.startsAt))} ${formatDayMonth(item.startsAt, locale)}`
                : undefined
            }
            title={title}
            kind={kindOf(item)}
            place={
              item.endsAt && !isCancelled(item)
                ? tRow('until', { place, time: formatTime(item.endsAt, locale) })
                : place
            }
            status={<StateOf item={item} now={now} />}
            off={isCancelled(item)}
            wrap={(row) => (
              <RowLink item={item} activeClubId={activeClubId}>
                {row}
              </RowLink>
            )}
          >
            {answer && (
              <Answer
                item={item}
                title={title}
                activeClubId={activeClubId}
                main={main && at === 0}
                t={t}
              />
            )}
          </GameRow>
        )
      })}
    </ul>
  )
}

/** What the row can be answered with, here or where the answer is given. */
function Answer({
  item,
  title,
  activeClubId,
  main,
  t,
}: {
  item: AgendaItem
  title: string
  activeClubId: string | null
  main: boolean
  t: ReturnType<typeof useTranslations<'Games'>>
}) {
  if (item.kind === 'match')
    return item.attendance ? (
      <ScheduleAnswer
        kind="match"
        clubId={item.attendance.clubId}
        id={item.attendance.matchId}
        title={title}
        main={main}
      />
    ) : null
  if (item.kind === 'game')
    // Its id is the end of its own page's path.
    return (
      <ScheduleAnswer
        kind="place"
        id={item.href.slice(item.href.lastIndexOf('/') + 1)}
        title={title}
        main={main}
      />
    )
  if (item.clubId === activeClubId)
    return (
      <ScheduleAnswer
        kind="event"
        id={item.href.slice(item.href.lastIndexOf('/') + 1)}
        title={title}
        main={main}
      />
    )
  // An event is answered inside its own club: go there, which makes it the active one.
  return (
    <div className="agenda-answer">
      <ClubLink
        clubId={item.clubId!}
        activeClubId={activeClubId}
        href={item.href}
        className={main ? 'btn btn-primary' : 'btn btn-secondary btn-small'}
      >
        {t('answer.open')}
        <span className="sr-only">: {title}</span>
      </ClubLink>
    </div>
  )
}
