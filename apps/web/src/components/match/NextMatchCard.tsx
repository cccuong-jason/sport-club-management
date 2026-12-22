import type { CSSProperties } from 'react'
import type { MatchPitchType, VenueStatus } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { directionsUrl } from '@/lib/week'
import type { CardFormat } from './data'
import {
  Kickoff,
  Seats,
  Shield,
  Side,
  SportLine,
  TrustMark,
  Whereabouts,
  teamName,
  trustKeyOf,
} from './parts'
import { Tag } from './Tag'

/** The viewer's answer for a match and the squad's (CORE-A); absent until core has it. */
export type Attendance = {
  mine: 'going' | 'absent' | 'pending'
  going: number
  /** Players the match needs; null when nobody set it. */
  needed: number | null
  confirm: () => Promise<void>
  decline: () => Promise<void>
}

export type NextMatch = {
  startsAt: Date
  sport: string
  pitchType: MatchPitchType | null
  format: CardFormat
  venue: {
    name: string | null
    address: string | null
    district: string | null
    location: { lat: number; lng: number } | null
    status: VenueStatus | null
  }
  /** The agreed state in words. */
  statusLabel: string
  attendance?: Attendance
  /** What the organiser asks of players: shirt colour, how to pay (CORE-A). */
  organiserNote?: string | null
} & (
  | { kind: 'match'; ownTeam: string; opponent: string }
  | { kind: 'game'; title: string; hostName: string; taken: number; capacity: number }
)

/**
 * Home's focal point: the viewer's next agreed match, what they still have to do for it, and the
 * buttons to do it. Every part without data in core stays out: the to-do bar and the answer
 * buttons need attendance, directions need the pitch's coordinates.
 */
export async function NextMatchCard({ m, now }: { m: NextMatch; now: Date }) {
  const [t, tGames, tSports, tHome, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getTranslations('Home.next'),
    getLocale(),
  ])
  const countdown = kickoffCountdown(m.startsAt, now)
  const time = formatTime(m.startsAt, locale)
  const date = `${formatWeekday(m.startsAt, locale)} ${formatDayMonth(m.startsAt, locale)}`
  const day = countdown
    ? `${date} · ${tGames(`countdown.${countdown.key}`, { count: countdown.count })}`
    : date
  const sportKey = m.sport as Parameters<typeof tSports>[0]
  const sport = tSports.has(sportKey) ? tSports(sportKey) : m.sport
  const kind = m.pitchType ? tGames(`pitchTypes.${m.pitchType}`) : t(`formats.${m.format}`)
  const trust = trustKeyOf(m.venue.status)
  const title =
    m.kind === 'match' ? tHome('versus', { home: m.ownTeam, away: m.opponent }) : m.title
  const { attendance: a, organiserNote } = m
  const pending = a?.mine === 'pending'
  const crest = 'w-[2.875rem] text-lg card-wide:w-16 card-wide:text-2xl'
  const name = cn(teamName, 'card-wide:text-[1.1875rem]')

  return (
    <div className="mc-wrap">
      <article
        aria-label={t('label', { title, when: `${date} ${time}` })}
        data-focal
        style={{ ...sportBar(m.sport), '--cut': '22px' } as CSSProperties}
        className="cut-card mc-card flex flex-col gap-3 px-4 py-3.5 card-wide:gap-3.5 card-wide:px-[1.375rem] card-wide:py-5"
      >
        <div className="flex min-h-6 min-w-0 items-center justify-between gap-2 pr-1.5">
          <SportLine
            sport={m.sport}
            label={sport}
            kind={kind.toLocaleLowerCase(locale) === sport.toLocaleLowerCase(locale) ? null : kind}
          />
          <span data-card-status>
            <Tag tone="ok">{m.statusLabel}</Tag>
          </span>
        </div>

        {m.kind === 'match' ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2.5">
            <h3 className="sr-only">{title}</h3>
            <Side crest={<Shield name={m.ownTeam} className={crest} />}>
              <span className={name}>{m.ownTeam}</span>
            </Side>
            <Kickoff time={time} day={day} large />
            <Side crest={<Shield name={m.opponent} side="away" className={crest} />}>
              <span className={name}>{m.opponent}</span>
            </Side>
          </div>
        ) : (
          <div className="flex flex-col gap-3 card-wide:flex-row card-wide:items-center card-wide:gap-5">
            <Kickoff time={time} day={day} large />
            <div className="min-w-0 space-y-2">
              <h3 className="mc-title text-lg font-bold leading-tight">{m.title}</h3>
              <p className="text-xs text-muted-foreground">{t('hostedBy', { host: m.hostName })}</p>
              <Seats
                filled={Math.min(m.taken, m.capacity)}
                capacity={m.capacity}
                label={t('people', { filled: m.taken, capacity: m.capacity })}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <div className="min-w-0">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
              <span className="truncate">{m.venue.name ?? t('venueTbc')}</span>
              {trust && (
                <TrustMark
                  trust={trust}
                  label={t(`venueTrust.${trust}`)}
                  className="size-[0.9375rem]"
                />
              )}
            </p>
            <Whereabouts
              place={m.venue.district ?? m.venue.address}
              location={m.venue.location}
              className="mt-0.5"
            />
          </div>
          {a && (
            <p className="text-[0.8125rem] text-muted-foreground" data-confirmed>
              <b className="numerals text-base text-foreground">
                {a.needed === null ? a.going : `${a.going}/${a.needed}`}
              </b>{' '}
              {tHome('confirmed')}
            </p>
          )}
        </div>

        {(pending || organiserNote) && (
          <p
            data-todo
            className="bg-warning/10 px-3 py-2 text-[0.8125rem] font-semibold text-warning shadow-[inset_3px_0_0_hsl(var(--warning))]"
          >
            {pending && tHome('pending')}
            {organiserNote && (
              <span className="font-normal text-foreground">
                {pending && ' · '}
                {organiserNote}
              </span>
            )}
          </p>
        )}

        {(a || m.venue.location) && (
          <div className="grid auto-cols-fr grid-cols-2 gap-2 card-wide:grid-flow-col card-wide:grid-cols-none">
            {a && (
              <form action={a.confirm} className="contents">
                <button
                  type="submit"
                  disabled={a.mine === 'going'}
                  className={cn(
                    'btn',
                    // Answered: a status, not a faded button.
                    a.mine === 'going'
                      ? 'bg-success/10 text-success disabled:opacity-100'
                      : 'btn-primary',
                  )}
                >
                  {a.mine === 'going' ? tHome('going') : tHome('confirm')}
                </button>
              </form>
            )}
            {m.venue.location && (
              <a
                href={directionsUrl(m.venue.location)}
                target="_blank"
                rel="noreferrer"
                className={cn('btn btn-secondary', !a && 'col-span-2 card-wide:col-span-1')}
              >
                {tHome('directions')}
              </a>
            )}
            {a && (
              <form action={a.decline} className="contents">
                <button
                  type="submit"
                  disabled={a.mine === 'absent'}
                  className="btn btn-ghost disabled:opacity-100 col-span-2 card-wide:col-span-1"
                >
                  {a.mine === 'absent' ? tHome('absent') : tHome('decline')}
                </button>
              </form>
            )}
          </div>
        )}
      </article>
    </div>
  )
}
