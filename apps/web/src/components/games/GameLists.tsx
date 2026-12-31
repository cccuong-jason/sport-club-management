import { getLocale, getTranslations } from 'next-intl/server'
import type { Messages } from 'next-intl'
import type { ReactNode } from 'react'
import { DateBlock } from '@/components/layout/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { SportBall } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { agendaGroup, isCancelled } from '@/lib/agenda'
import { SHOW_DEPOSIT } from '@/lib/features'
import { formatTime } from '@/lib/format'
import type { AgendaItem } from '@/lib/server/player'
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
      <Link href={item.href} className="agenda-row">
        {children}
      </Link>
    )
  if (item.kind !== 'event' || !item.clubId) return <div className="agenda-row">{children}</div>
  return (
    <ClubLink
      clubId={item.clubId}
      activeClubId={activeClubId}
      href={item.href}
      className="agenda-row"
    >
      {children}
    </ClubLink>
  )
}

/**
 * Rows of the schedule in a panel: the day, the time, the title, the place, and a state only where the
 * group's name does not say it. With `answer` each row has its two buttons under it: `main` is the
 * page's main action, `small` the ones that can wait.
 */
export async function AgendaList({
  items,
  activeClubId,
  now,
  answer,
}: {
  items: AgendaItem[]
  activeClubId: string | null
  /** Server clock, for "today" and "tomorrow". */
  now: Date
  answer?: 'main' | 'small'
}) {
  const [t, tHome, tMatch, tSports, locale] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Home'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getLocale(),
  ])

  const stateOf = (item: AgendaItem): string | null => {
    if (isCancelled(item))
      return item.kind === 'match' && t.has(matchStatusKey(item.status))
        ? t(matchStatusKey(item.status))
        : null
    if (item.kind === 'event') return item.myRsvp === 'maybe' ? t('rsvp.maybe') : null
    if (item.kind === 'game') {
      if (item.place === null) return tHome('week.organising')
      return item.place === 'confirmed' ? null : tMatch(`status.${gameState(item.place)}`)
    }
    return item.status === 'confirmed' ? null : t(matchStatusKey(item.status))
  }

  return (
    <ul className="agenda">
      {items.map((item) => {
        const sportId = item.kind === 'match' ? item.matchSport : item.sport
        const sport = tSports.has(sportId as Parameters<typeof tSports>[0])
          ? tSports(sportId as Parameters<typeof tSports>[0])
          : sportId
        const title =
          item.kind === 'event'
            ? item.title
            : item.kind === 'game'
              ? (item.note ?? tMatch(`titles.${item.format}`, { host: item.hostName }))
              : item.opponent
                ? t('versus', { opponent: item.opponent })
                : t('awaitingOpponent')
        const time = item.kind === 'event' ? item.startTime : formatTime(item.startsAt, locale)
        const where = item.kind === 'event' ? item.location : item.venue
        const group = agendaGroup(item)
        const state = stateOf(item)
        return (
          <li key={item.key}>
            <RowLink item={item} activeClubId={activeClubId}>
              <DateBlock
                date={item.startsAt}
                locale={locale}
                now={now}
                state={
                  group === 'cancelled' ? 'past' : group === 'accepted' ? 'accepted' : undefined
                }
              />
              <span className="agenda-text">
                {time && <span className="agenda-time">{time}</span>}
                <span className="agenda-title">{title}</span>
                <span className="agenda-place">
                  <span className="sr-only">{sport}. </span>
                  {[where, item.clubName].filter(Boolean).join(', ')}
                </span>
                {state && <span className="agenda-state">{state}</span>}
              </span>
              <SportBall sport={sportId} size={112} />
            </RowLink>
            {answer && (
              <Answer
                item={item}
                title={title}
                activeClubId={activeClubId}
                main={answer === 'main'}
                t={t}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

const gameState = (place: 'offered' | 'requested' | string) =>
  place === 'offered' || place === 'requested' ? place : 'waitlisted'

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
  t: Awaited<ReturnType<typeof getTranslations<'Games'>>>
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
