import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  Flag,
  Hourglass,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { ClubLink } from '@/components/shell/ClubLink'
import { SportBall, SportCourt, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { SHOW_DEPOSIT } from '@/lib/features'
import { formatDayMonth, formatTime } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { isCancelled, type AgendaItem } from '@/lib/server/player'
import { vnDayKey, weekdayKey } from '@/lib/week'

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

type State = { label: string; icon: LucideIcon }

const RSVP_ICON = { yes: CircleCheck, no: CircleX, maybe: CircleHelp } as const

/** The row's one status: an icon and its words, as in Home's hero. Never colour alone, no chip. */
function RowState({ label, icon: Icon }: State) {
  return (
    <span className="agenda-state">
      <Icon aria-hidden />
      {label}
    </span>
  )
}

/**
 * The player's upcoming events, matches and games, a card lying on its side for each: the day on
 * the sport's court, the ball over its curved edge, then the time, the title, the place and one
 * status (something to answer, the viewer's place, a cancellation).
 */
export async function AgendaList({
  items,
  activeClubId,
  now,
}: {
  items: AgendaItem[]
  activeClubId: string | null
  /** Server clock, for "today" and "tomorrow". */
  now: Date
}) {
  const [t, tHome, tMatch, tSports, locale] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Home'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getLocale(),
  ])

  const stateOf = (item: AgendaItem): State | null => {
    if (isCancelled(item))
      return {
        icon: CircleX,
        label:
          item.kind === 'match' && t.has(matchStatusKey(item.status))
            ? t(matchStatusKey(item.status))
            : tMatch('status.cancelled'),
      }
    if (item.kind === 'event') {
      if (item.myRsvp) return { icon: RSVP_ICON[item.myRsvp], label: t(`rsvp.${item.myRsvp}`) }
      return item.rsvpOpen ? { icon: Hourglass, label: t('rsvp.none') } : null
    }
    if (item.kind === 'game') {
      if (item.place === null) return { icon: Flag, label: tHome('week.organising') }
      if (item.place === 'confirmed') return { icon: CircleCheck, label: tMatch('status.joined') }
      // A move-up offer lapses: the one game state with something to do (ADR 0053).
      if (item.place === 'offered') return { icon: Hourglass, label: tMatch('status.offered') }
      return {
        icon: Clock,
        label: tMatch(item.place === 'requested' ? 'status.requested' : 'status.waitlisted'),
      }
    }
    if (item.needsAttendance) return { icon: Hourglass, label: t('rsvp.none') }
    if (item.attendance?.mine === 'absent') return { icon: CircleX, label: tHome('next.absent') }
    return {
      icon: item.status === 'confirmed' ? CircleCheck : Clock,
      label: t(matchStatusKey(item.status)),
    }
  }

  return (
    <ul className="grid gap-3">
      {items.map((item) => {
        const sportId = item.kind === 'match' ? item.matchSport : item.sport
        const sport = tSports.has(sportId as Parameters<typeof tSports>[0])
          ? tSports(sportId as Parameters<typeof tSports>[0])
          : sportId
        const cancelled = isCancelled(item)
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
        const word = dayWord(item.startsAt, now)
        const state = stateOf(item)
        return (
          <li key={item.key} style={sportStyle(sportId)} data-cancelled={cancelled || undefined}>
            <RowLink item={item} activeClubId={activeClubId}>
              <SportCourt sport={sportId} />
              <SportBall sport={sportId} size={112} />
              <span className="agenda-day">
                <span>
                  {word ? tMatch(`day.${word}`) : tHome(`weekday.${weekdayKey(item.startsAt)}`)}
                </span>
                <b>{Number(vnDayKey(item.startsAt).slice(8))}</b>
                <span className="sr-only">{formatDayMonth(item.startsAt, locale)}</span>
              </span>
              {time && <span className="agenda-time">{time}</span>}
              <span className="agenda-text">
                <span className="agenda-title">{title}</span>
                <span className="agenda-place">
                  <span className="sr-only">{sport}. </span>
                  {[where, item.clubName].filter(Boolean).join(', ')}
                </span>
              </span>
              {state && <RowState {...state} />}
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}
