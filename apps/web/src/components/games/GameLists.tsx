import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import { Badge, type BadgeTone } from '@/components/match/Badge'
import { CountdownPill } from '@/components/match/CountdownPill'
import { DateBlock } from '@/components/layout/page'
import { ClubLink } from '@/components/shell/ClubLink'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
import type { AgendaItem } from '@/lib/server/player'
import { cn } from '@/lib/utils'

const statusKey = (s: string) =>
  `matchStatus.${s}` as `matchStatus.${keyof Messages['Games']['matchStatus']}`

const row =
  'flex w-full items-center gap-3 py-3 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

/** Status pill: neutral by default, success for confirmed/going, an amber rim for waiting (amber text fails AA on light). */
function Pill({ tone, children }: { tone: 'ok' | 'wait' | 'none'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-xs font-semibold',
        tone === 'ok' && 'border-success/40 text-success',
        tone === 'wait' && 'border-warning text-foreground',
        tone === 'none' && 'text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
}

/** Match state, in the card's badge language: waiting, locked in, cancelled. */
const MATCH_TONE: Record<string, [BadgeTone, 'pending' | 'lock' | 'cancel']> = {
  open: ['warn', 'pending'],
  locked: ['ok', 'lock'],
  cancelled: ['bad', 'cancel'],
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
  if (item.kind === 'match')
    return <div className={cn(row, 'hover:bg-transparent')}>{children}</div>
  return (
    <ClubLink clubId={item.clubId} activeClubId={activeClubId} href={item.href} className={row}>
      {children}
    </ClubLink>
  )
}

/** The player's upcoming events and matches across clubs. */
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
  const [t, tEvents, tSports, locale] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Events'),
    getTranslations('Sports'),
    getLocale(),
  ])
  return (
    <ul className="divide-y border-y">
      {items.map((item) => {
        const sportId = item.kind === 'match' ? item.matchSport : item.sport
        const sport = tSports.has(sportId as Parameters<typeof tSports>[0])
          ? tSports(sportId as Parameters<typeof tSports>[0])
          : sportId
        const title =
          item.kind === 'event'
            ? item.title
            : item.opponent
              ? t('versus', { opponent: item.opponent })
              : t('awaitingOpponent')
        const time =
          item.kind === 'event' ? (item.startTime ?? '') : formatTime(item.startsAt, locale)
        const where = item.kind === 'event' ? item.location : item.venue
        const kind = item.kind === 'event' ? tEvents(`type.${item.eventType}`) : t('kinds.game')
        const countdown =
          item.kind === 'match' && item.postState === 'cancelled'
            ? null
            : kickoffCountdown(item.startsAt, now)
        return (
          <li key={item.key}>
            <RowLink item={item} activeClubId={activeClubId}>
              <DateBlock
                weekday={formatWeekday(item.startsAt, locale)}
                dayMonth={formatDayMonth(item.startsAt, locale)}
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                  <SportIcon sport={sportId} className="text-muted-foreground" />
                  <span className="truncate">{title}</span>
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                  {countdown && <CountdownPill countdown={countdown} />}
                  <span className="truncate">
                    {[time, kind, item.clubName, sport, where].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </span>
              {item.kind === 'event' ? (
                item.rsvpOpen ? (
                  <Pill tone={item.myRsvp === 'yes' ? 'ok' : item.myRsvp ? 'none' : 'wait'}>
                    {t(`rsvp.${item.myRsvp ?? 'none'}`)}
                  </Pill>
                ) : null
              ) : (
                <Badge
                  tone={(MATCH_TONE[item.postState] ?? MATCH_TONE.open!)[0]}
                  icon={(MATCH_TONE[item.postState] ?? MATCH_TONE.open!)[1]}
                >
                  {t.has(statusKey(item.status)) ? t(statusKey(item.status)) : item.status}
                </Badge>
              )}
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}
