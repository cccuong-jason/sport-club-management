import type { CSSProperties } from 'react'
import type { MatchPitchType, VenueStatus } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
import { sportVars } from '@/lib/sport'
import { NightBadge } from './Badge'
import { courtKindOf } from './Court'
import { Led, Shield, Slot, Stadium, TrustMark, teamName, trustKeyOf } from './parts'

export type NextMatch = {
  ownTeam: string
  opponent: string | null
  startsAt: Date
  sport: string
  pitchType: MatchPitchType | null
  venue: string | null
  venueAddress: string | null
  venueStatus: VenueStatus | null
  /** The agreed state in words (confirmed; with deposits hidden, also accepted). */
  statusLabel: string
}

/**
 * Home's one focal point (DESIGN.md section 5): the player's next agreed match as the only large
 * night card. The player's team on the left, the LED kick-off with the day and how far off it is,
 * the opponent on the right; the venue with its trust mark; one status. It is not a link: a
 * match has no page of its own on the web yet.
 */
export async function NextMatchCard({ m, now }: { m: NextMatch; now: Date }) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const countdown = kickoffCountdown(m.startsAt, now)
  const date = `${formatWeekday(m.startsAt, locale)} ${formatDayMonth(m.startsAt, locale)}`
  const sport = tSports.has(m.sport as Parameters<typeof tSports>[0])
    ? tSports(m.sport as Parameters<typeof tSports>[0])
    : m.sport
  const kind = m.pitchType ? tGames(`pitchTypes.${m.pitchType}`) : null
  const trust = trustKeyOf(m.venueStatus)
  const title = m.opponent ? tGames('versus', { opponent: m.opponent }) : tGames('awaitingOpponent')
  const crest = 'w-12 card-wide:w-[4.5rem]'
  const name = `${teamName} card-wide:text-base`
  return (
    <div className="fl-wrap rounded-3xl">
      <article
        aria-label={t('label', { title, when: `${date} ${formatTime(m.startsAt, locale)}` })}
        data-focal
        style={sportVars(m.sport) as CSSProperties}
        className="fl-card flex min-h-[15rem] flex-col rounded-3xl card-wide:min-h-[16.5rem]"
      >
        <Stadium court={courtKindOf(m.sport, m.pitchType)} needed={null} />
        <div className="relative z-10 flex flex-1 flex-col gap-4 p-4 card-wide:p-6">
          <h3 className="sr-only">{title}</h3>
          <div className="grid flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 card-wide:gap-6">
            <div className="flex min-w-0 flex-col items-center gap-2">
              <Shield name={m.ownTeam} className={crest} />
              <span className={name}>{m.ownTeam}</span>
            </div>
            <Led
              time={formatTime(m.startsAt, locale)}
              sub={{
                date: countdown
                  ? `${date} · ${tGames(`countdown.${countdown.key}`, { count: countdown.count })}`
                  : date,
                end: '',
              }}
              large
            />
            <div className="flex min-w-0 flex-col items-center gap-2">
              {m.opponent ? (
                <Shield name={m.opponent} className={crest} />
              ) : (
                <Slot className={crest} />
              )}
              <span className={name}>{m.opponent ?? t('challenger')}</span>
            </div>
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="fl-lift flex min-w-0 items-center gap-1 text-sm font-semibold leading-tight">
                <span className="truncate">{m.venue ?? t('venueTbc')}</span>
                {trust && (
                  <TrustMark trust={trust} label={t(`venueTrust.${trust}`)} className="size-4" />
                )}
              </p>
              <p className="fl-lift flex min-w-0 items-center gap-1.5 text-[0.75rem] text-night-muted">
                <SportIcon sport={m.sport} className="size-3.5 shrink-0" />
                <span className="truncate">
                  {[m.venueAddress, kind ?? sport].filter(Boolean).join(' · ')}
                </span>
              </p>
            </div>
            <span className="shrink-0" data-card-status>
              <NightBadge tone="ok" icon="lock">
                {m.statusLabel}
              </NightBadge>
            </span>
          </div>
        </div>
      </article>
    </div>
  )
}
