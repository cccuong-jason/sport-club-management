import type { CSSProperties } from 'react'
import type { MatchPitchType, VenueStatus } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { districtNumber, formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { directionsUrl } from '@/lib/week'
import { AnswerPanel, AnswerProvider, GoingCount, type Attendance } from './AnswerPanel'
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
import { Surface } from './Surface'
import { Tag } from './Tag'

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
  /** Who is coming (ADR 0056); null for a game, where a place is the answer. */
  attendance: Attendance | null
  /** What the organiser asks of the two teams: shirt colour, how to pay. */
  organiserNote: string | null
} & (
  | { kind: 'match'; ownTeam: string; opponent: string }
  | { kind: 'game'; title: string; hostName: string; taken: number; capacity: number }
)

/**
 * Home's focal point: the viewer's next agreed match, what they still have to do for it, and the
 * buttons to do it (AnswerPanel). A part without data stays out: directions need the pitch's
 * coordinates.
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
  const districtNo = m.venue.district && districtNumber(m.venue.district)
  const place = districtNo
    ? t('district', { number: districtNo })
    : (m.venue.district ?? m.venue.address)
  const title =
    m.kind === 'match' ? tHome('versus', { home: m.ownTeam, away: m.opponent }) : m.title
  const crest = 'w-[2.875rem] text-lg card-wide:w-16 card-wide:text-2xl'
  const name = cn(teamName, 'card-wide:w-auto card-wide:text-[1.1875rem]')

  // "FC Ben Nghe · 6 going": on one line where the card is wide, else the count goes below.
  const sideName = (team: string, side: 'own' | 'opponent') => (
    <p className="max-w-full card-wide:flex card-wide:items-baseline card-wide:justify-center card-wide:gap-1.5">
      <span className={name}>{team}</span>
      {m.attendance && (
        <>
          <span aria-hidden className="hidden text-muted-foreground card-wide:inline">
            ·
          </span>{' '}
          <GoingCount
            side={side}
            className="block whitespace-nowrap text-[0.8125rem] text-muted-foreground card-wide:text-sm"
          />
        </>
      )}
    </p>
  )

  return (
    <div className="mc-wrap">
      <article
        aria-label={t('label', { title, when: `${date} ${time}` })}
        data-focal
        style={{ ...sportBar(m.sport), '--cut': '22px' } as CSSProperties}
        className="cut-card mc-card flex flex-col gap-3 px-4 py-3.5 card-wide:gap-3.5 card-wide:px-[1.375rem] card-wide:py-5"
      >
        <Surface sport={m.sport} pitchType={m.pitchType} />
        <AnswerProvider attendance={m.attendance}>
          <div className="flex min-h-6 min-w-0 items-center justify-between gap-2 pr-1.5">
            <SportLine
              sport={m.sport}
              label={sport}
              kind={
                kind.toLocaleLowerCase(locale) === sport.toLocaleLowerCase(locale) ? null : kind
              }
            />
            <span data-card-status>
              <Tag tone="ok">{m.statusLabel}</Tag>
            </span>
          </div>

          {m.kind === 'match' ? (
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2.5">
              <h3 className="sr-only">{title}</h3>
              <Side crest={<Shield name={m.ownTeam} className={crest} />}>
                {sideName(m.ownTeam, 'own')}
              </Side>
              <Kickoff time={time} day={day} large />
              <Side crest={<Shield name={m.opponent} side="away" className={crest} />}>
                {sideName(m.opponent, 'opponent')}
              </Side>
            </div>
          ) : (
            <div className="flex flex-col gap-3 card-wide:flex-row card-wide:items-center card-wide:gap-5">
              <Kickoff time={time} day={day} large />
              <div className="min-w-0 space-y-2">
                <h3 className="mc-title text-lg font-bold leading-tight">{m.title}</h3>
                <p className="text-xs text-muted-foreground">
                  {t('hostedBy', { host: m.hostName })}
                </p>
                <Seats
                  filled={Math.min(m.taken, m.capacity)}
                  capacity={m.capacity}
                  label={t('people', { filled: m.taken, capacity: m.capacity })}
                />
              </div>
            </div>
          )}

          <AnswerPanel
            note={m.organiserNote}
            directions={m.venue.location && directionsUrl(m.venue.location)}
            venue={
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
                <Whereabouts place={place} location={m.venue.location} className="mt-0.5" />
              </div>
            }
          />
        </AnswerProvider>
      </article>
    </div>
  )
}
