import type { OpenMatchItem } from '@scm/contract'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { DateBlock, labelClass } from '@/components/layout/page'
import { ClubLink } from '@/components/shell/ClubLink'
import {
  formatDayMonth,
  formatTime,
  formatVnd,
  formatWeekday,
  isSport,
  percent,
} from '@/lib/format'
import type { AgendaItem } from '@/lib/server/player'
import { BAND_CHIP } from '@/lib/sport'
import { cn } from '@/lib/utils'

const statusKey = (s: string) =>
  `matchStatus.${s}` as `matchStatus.${keyof Messages['Games']['matchStatus']}`

const row =
  'flex w-full items-center gap-3 py-3 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

/** Status pill: neutral by default, success for confirmed/going, warning for waiting. */
function Pill({ tone, children }: { tone: 'ok' | 'wait' | 'none'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-xs font-semibold',
        tone === 'ok' && 'border-success/40 text-success',
        tone === 'wait' && 'border-warning/50 text-warning',
        tone === 'none' && 'text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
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
}: {
  items: AgendaItem[]
  activeClubId: string | null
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
        const sport = isSport(item.sport) ? tSports(item.sport) : item.sport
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
        return (
          <li key={item.key}>
            <RowLink item={item} activeClubId={activeClubId}>
              <DateBlock
                weekday={formatWeekday(item.startsAt, locale)}
                dayMonth={formatDayMonth(item.startsAt, locale)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{title}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {[time, kind, item.clubName, sport, where].filter(Boolean).join(' · ')}
                </span>
              </span>
              {item.kind === 'event' ? (
                item.rsvpOpen ? (
                  <Pill tone={item.myRsvp === 'yes' ? 'ok' : item.myRsvp ? 'none' : 'wait'}>
                    {t(`rsvp.${item.myRsvp ?? 'none'}`)}
                  </Pill>
                ) : null
              ) : (
                <Pill tone={item.status === 'confirmed' ? 'ok' : 'wait'}>
                  {t.has(statusKey(item.status)) ? t(statusKey(item.status)) : item.status}
                </Pill>
              )}
            </RowLink>
          </li>
        )
      })}
    </ul>
  )
}

function LevelRange({ min, max, label }: { min: number; max: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label={label}>
      <span className={cn('size-2.5 rounded-full', BAND_CHIP[min])} aria-hidden />
      {max !== min && (
        <>
          <span className="h-px w-2 bg-border" aria-hidden />
          <span className={cn('size-2.5 rounded-full', BAND_CHIP[max])} aria-hidden />
        </>
      )}
      <span className="text-sm tabular-nums">{label}</span>
    </span>
  )
}

/** Open games other teams posted. Rows on phones, columns from 1024px. */
export async function OpenGamesList({ items, locale }: { items: OpenMatchItem[]; locale: string }) {
  const t = await getTranslations('Games')
  return (
    <div className="border-y">
      <div
        className={cn(
          'hidden grid-cols-[4rem_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b py-2 xl:grid',
          labelClass,
        )}
        aria-hidden
      >
        <span>{t('columns.when')}</span>
        <span>{t('columns.host')}</span>
        <span>{t('columns.where')}</span>
        <span>{t('columns.level')}</span>
        <span className="text-right">{t('columns.fee')}</span>
      </div>
      <ul className="divide-y">
        {items.map(({ post, host, levelFit }) => {
          const startsAt = new Date(post.startsAt)
          const noShow = percent(host.reliability.noShowRate)
          const share = post.feeShares?.guest ?? null
          const levelLabel =
            post.levelMin === post.levelMax
              ? t('level', { band: post.levelMin })
              : t('levelRange', { min: post.levelMin, max: post.levelMax })
          return (
            <li
              key={post.id}
              className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-3 xl:grid-cols-[4rem_minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] xl:gap-x-4"
            >
              <DateBlock
                weekday={formatWeekday(startsAt, locale)}
                dayMonth={formatDayMonth(startsAt, locale)}
              />
              <div className="min-w-0">
                <p className="truncate font-semibold">{post.hostClubName}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {[
                    formatTime(startsAt, locale),
                    t(`pitchTypes.${post.pitchType}`),
                    host.reliability.lowSample
                      ? t('newTeam')
                      : t('hostMatches', { count: host.reliability.matches }),
                    noShow !== null && !host.reliability.lowSample
                      ? t('noShowRate', { percent: noShow })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <p className="col-start-2 truncate text-sm text-muted-foreground xl:col-start-auto xl:text-foreground">
                {post.venue.name || t('venueTbc')}
              </p>
              <div className="col-start-2 flex flex-wrap items-center gap-2 xl:col-start-auto">
                <LevelRange min={post.levelMin} max={post.levelMax} label={levelLabel} />
                {levelFit?.declaredBands && (
                  <span className="text-xs font-semibold text-success">{t('fits')}</span>
                )}
              </div>
              <div className="col-start-2 text-sm xl:col-start-auto xl:text-right">
                <p className="font-semibold tabular-nums">
                  {share === null ? t('noFee') : formatVnd(share)}
                </p>
                {post.depositAmount > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('deposit', { amount: formatVnd(post.depositAmount) })}
                  </p>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
