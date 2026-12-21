import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import { DateBlock } from '@/components/layout/page'
import { ClubLink } from '@/components/shell/ClubLink'
import { SHOW_DEPOSIT } from '@/lib/features'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { isSoon, kickoffCountdown } from '@/lib/kickoff'
import type { AgendaItem } from '@/lib/server/player'
import { cn } from '@/lib/utils'

const row =
  'relative flex min-h-16 w-full items-center gap-3 rounded-xl p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

/** With deposits hidden (`SHOW_DEPOSIT`), a match waiting for its deposit reads as accepted. */
export function matchStatusKey(status: string) {
  return `matchStatus.${!SHOW_DEPOSIT && status === 'pending_deposit' ? 'accepted' : status}` as `matchStatus.${keyof Messages['Games']['matchStatus']}`
}

/** Events open their page (switching club if needed); matches have no web page yet. */
function RowLink({
  item,
  activeClubId,
  children,
}: {
  item: AgendaItem
  activeClubId: string | null
  children: React.ReactNode
}) {
  if (item.kind === 'match') return <div className={row}>{children}</div>
  return (
    <ClubLink
      clubId={item.clubId}
      activeClubId={activeClubId}
      href={item.href}
      className={cn(row, 'hover:bg-surface-raised')}
    >
      {children}
    </ClubLink>
  )
}

/**
 * The player's upcoming events and matches across clubs, calm (DESIGN.md section 5): one filled
 * tile, rows apart by space, no separators. A row is a date block, one title and one meta line
 * (the sport as an icon, then the time and the place; never the viewer's own team), and on the
 * right one short state: how far off it is, the RSVP to give, or a cancellation in small red
 * text (the title struck through, the row muted).
 */
export async function AgendaList({
  items,
  activeClubId,
  now,
}: {
  items: AgendaItem[]
  activeClubId: string | null
  /** Server clock for the countdowns. */
  now: Date
}) {
  const [t, tSports, locale] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  return (
    <ul className="space-y-1 rounded-2xl bg-surface p-2">
      {items.map((item) => {
        const sportId = item.kind === 'match' ? item.matchSport : item.sport
        const sport = tSports.has(sportId as Parameters<typeof tSports>[0])
          ? tSports(sportId as Parameters<typeof tSports>[0])
          : sportId
        const cancelled = item.kind === 'match' && item.postState === 'cancelled'
        const title =
          item.kind === 'event'
            ? item.title
            : item.opponent
              ? t('versus', { opponent: item.opponent })
              : t('awaitingOpponent')
        const time =
          item.kind === 'event' ? (item.startTime ?? '') : formatTime(item.startsAt, locale)
        const where = item.kind === 'event' ? item.location : item.venue
        const countdown = cancelled ? null : kickoffCountdown(item.startsAt, now)
        const state = cancelled ? (
          <span className="text-xs font-semibold text-danger">
            {t.has(matchStatusKey(item.status)) ? t(matchStatusKey(item.status)) : item.status}
          </span>
        ) : item.kind === 'event' && item.rsvpOpen && item.myRsvp === null ? (
          <span className="text-xs font-semibold text-action-ink">{t('rsvp.none')}</span>
        ) : countdown ? (
          <span
            className={cn(
              'text-xs',
              isSoon(countdown) ? 'font-semibold text-foreground' : 'text-muted-foreground',
            )}
          >
            {t(`countdown.${countdown.key}`, { count: countdown.count })}
          </span>
        ) : null
        return (
          <li key={item.key}>
            <RowLink item={item} activeClubId={activeClubId}>
              <DateBlock
                weekday={formatWeekday(item.startsAt, locale)}
                dayMonth={formatDayMonth(item.startsAt, locale)}
              />
              <span className={cn('min-w-0 flex-1', cancelled && 'text-muted-foreground')}>
                <span
                  className={cn(
                    'line-clamp-2 break-words font-semibold leading-snug',
                    cancelled && 'line-through',
                  )}
                >
                  {title}
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                  <SportIcon sport={sportId} className="size-4 shrink-0" />
                  <span className="sr-only">{sport}</span>
                  <span className="truncate">{[time, where].filter(Boolean).join(' · ')}</span>
                </span>
              </span>
              {state && <span className="shrink-0 pl-2 text-right">{state}</span>}
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}
