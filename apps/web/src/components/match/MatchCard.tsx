import type { CSSProperties } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { districtNumber, formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { formatVnd } from '@/lib/money'
import { monogram, sportBar } from '@/lib/sport'
import { Link } from '@/i18n/routing'
import { cn } from '@/lib/utils'
import type { HostReliability } from '@scm/contract'
import { HELD_STATUS, JoinedAction, type HeldState } from '@/components/games/JoinedAction'
import { expectedOutcome } from '@/components/games/quick-join'
import { CLOSING_SOON_MS, isTeamMatch, placesLeft, timeLeft, type MatchCardData } from './data'
import { JoinButton, type JoinButtonProps } from './JoinButton'
import {
  Kickoff,
  Level,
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
import { Tag, type Tone } from './Tag'

/*
 * The match card, v5 (ADR 0051; DESIGN.md section 9): six facts and one action. When; the pitch
 * and its district; the kind of game; whether the level fits; places left or the deadline; how
 * far the host can be relied on; then one full-width button. A game of individual players shows
 * its title and a row of seats; a match between clubs is head to head. No money (the confirm
 * step says it), no amenities, no stars.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

type Status = { tone: Tone; label: string; dot?: boolean }

/** "1h20", "45 min": what is left before the post closes. */
function leftText(closesAt: Date, now: Date, t: T): string | null {
  const left = timeLeft(closesAt, now)
  if (!left) return null
  if (left.hours === 0) return t('duration.minutes', { minutes: left.minutes })
  if (left.minutes === 0) return t('duration.hours', { hours: left.hours })
  return t('duration.hoursMinutes', {
    hours: left.hours,
    minutes: String(left.minutes).padStart(2, '0'),
  })
}

/**
 * One status at most, the most useful first: cancelled; the viewer's own place; a state that
 * ends the search (full, waitlist, locked); how long is left when it closes soon; places left.
 */
function statusOf(d: MatchCardData, now: Date, t: T, compact: boolean): Status | null {
  if (d.slotState === 'cancelled') return { tone: 'bad', label: t('status.cancelled') }
  switch (d.myPlace) {
    case 'confirmed':
      return { tone: 'ok', label: t('status.joined') }
    case 'offered':
      return { tone: 'warn', label: t('status.offered') }
    case 'waitlisted':
      return { tone: 'mute', label: t('status.waitlisted') }
    case 'requested':
      return { tone: 'mute', label: t('status.requested') }
  }
  switch (d.slotState) {
    case 'full':
      return { tone: 'mute', label: t('status.full') }
    case 'waitlist':
      return { tone: 'mute', label: t('status.waitlist') }
    case 'locked':
      return { tone: isTeamMatch(d) ? 'ok' : 'mute', label: t('status.locked') }
  }
  if (d.closesAt && d.closesAt.getTime() - now.getTime() <= CLOSING_SOON_MS) {
    const time = leftText(d.closesAt, now, t)
    if (time)
      return {
        tone: 'warn',
        dot: true,
        label: compact
          ? t('status.closing', { time })
          : t(isTeamMatch(d) ? 'status.closingMatch' : 'status.closingGame', { time }),
      }
  }
  const left = placesLeft(d)
  return left ? { tone: 'ok', label: t('status.placesLeft', { count: left }) } : null
}

const trustText = (h: HostReliability, t: T) =>
  h.kind === 'rate'
    ? t('trust.onTime', { percent: h.percent })
    : t(h.kind === 'new' ? 'trust.new' : 'trust.neverCancelled')

/** The one action on the card, or null when there is nothing the viewer can do. */
function actionOf(
  d: MatchCardData,
  m: { t: T; title: string; when: string; captain: Captain | null; now: Date; locale: string },
): JoinButtonProps | null {
  const { t } = m
  const venue = d.venue.name || t('venueTbc')
  const lines = [m.when, venue]
  if (d.terms.kind === 'match') {
    if (!m.captain || d.slotState !== 'open') return null
    const { shareToken, pitchShare, deposit } = d.terms
    return {
      target: { kind: 'match', clubId: m.captain.clubId, shareToken },
      label: t('cta.accept', { team: m.captain.name }),
      name: `${m.title}, ${m.when}`,
      // Taking a match commits the whole team, so it always asks once.
      confirm: {
        title: t('confirm.acceptTitle', { team: m.captain.name, host: d.hostName }),
        lines: [
          ...lines,
          pitchShare === null ? null : t('confirm.pitchShare', { amount: formatVnd(pitchShare) }),
          deposit > 0 ? t('confirm.deposit', { amount: formatVnd(deposit) }) : null,
        ].filter((x) => x !== null),
        positions: [],
      },
    }
  }
  const joinable =
    d.slotState === 'open' ||
    d.slotState === 'almost_full' ||
    d.slotState === 'full' ||
    d.slotState === 'waitlist'
  if (!joinable || d.myPlace) return null
  const { pricePerPerson, joinMode, leaveFreeUntil } = d.terms
  const waits = placesLeft(d) === 0
  const label =
    joinMode === 'request' ? t('cta.request') : waits ? t('cta.waitlist') : t('cta.join')
  // The leave rule, said before a held place is taken (ADR 0053): free until the cut-off.
  const cutoff = new Date(leaveFreeUntil)
  const leaveLine =
    joinMode === 'request' || waits
      ? null
      : cutoff > m.now
        ? t('confirm.leaveFree', {
            time: `${formatTime(cutoff, m.locale)} ${formatWeekday(cutoff, m.locale)} ${formatDayMonth(cutoff, m.locale)}`,
          })
        : t('confirm.leaveLate')
  return {
    target: {
      kind: 'game',
      gameId: d.id,
      // An unknown capacity has room.
      outcome: expectedOutcome({ joinMode, placesLeft: placesLeft(d) ?? 1 }),
      leaveFreeUntil,
    },
    label,
    name: `${m.title}, ${m.when}`,
    // A free game holds the place at once; a price or a position is settled first.
    confirm:
      pricePerPerson > 0 || d.openPositions.length > 0
        ? {
            title: m.title,
            lines: [
              ...lines,
              pricePerPerson > 0
                ? t('confirm.price', { amount: formatVnd(pricePerPerson) })
                : t('confirm.free'),
              ...(leaveLine ? [leaveLine] : []),
            ],
            positions: d.openPositions.map((p) => ({ id: p, label: t(`positions.${p}`) })),
          }
        : null,
  }
}

/** The team the viewer may accept matches for. */
export type Captain = { clubId: string; name: string }

type CardProps = {
  d: MatchCardData
  now: Date
  captain?: Captain | null
  /** Home's list: the clock without its day, one line of place, distance and fit. */
  compact?: boolean
  /** False on the game's own page, where the place panel holds the actions. */
  withAction?: boolean
}

export async function MatchCard({
  d,
  now,
  captain = null,
  compact = false,
  withAction = true,
}: CardProps) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const team = isTeamMatch(d)
  const sportKey = d.sport as Parameters<typeof tSports>[0]
  const sport = tSports.has(sportKey) ? tSports(sportKey) : d.sport
  const kind = d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`)
  const title = team
    ? t('titles.team_match', { host: d.hostName })
    : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const day = word ? t(`day.${word}`) : date
  const when = `${date} ${time}`
  const status = statusOf(d, now, t, compact)
  const venueTrust = trustKeyOf(d.venue.status)
  const districtNo = d.venue.district && districtNumber(d.venue.district)
  const place = districtNo
    ? t('district', { number: districtNo })
    : (d.venue.district ?? d.venue.address)
  const fits = d.fits === true ? (team ? t('fitsTeam') : t('fitsYou')) : null
  const level =
    d.levelMin === d.levelMax
      ? {
          label: t('levelShortOne', { band: d.levelMin }),
          aria: t('level', { band: d.levelMin }),
        }
      : {
          label: t('levelShort', { min: d.levelMin, max: d.levelMax }),
          aria: t('levelRange', { min: d.levelMin, max: d.levelMax }),
        }
  const action = withAction ? actionOf(d, { t, title, when, captain, now, locale }) : null
  // A game the viewer holds a place in: its state and the way to its page (#55).
  const held =
    d.myPlace && d.myPlace in HELD_STATUS && d.href ? (
      <JoinedAction
        href={d.href}
        state={d.myPlace as HeldState}
        status={t(`status.${HELD_STATUS[d.myPlace as HeldState]}`)}
        view={t('viewGame')}
        name={`${title}, ${when}`}
      />
    ) : null
  const cancelled = d.slotState === 'cancelled'

  return (
    <div className="mc-wrap h-full">
      <article
        aria-label={t('label', { title, when })}
        style={sportBar(d.sport) as CSSProperties}
        data-match-card
        data-compact={compact || undefined}
        className={cn(
          'cut-card mc-card flex h-full flex-col p-4 pb-3.5',
          compact ? 'gap-2.5' : 'gap-3',
        )}
      >
        <Surface sport={d.sport} pitchType={d.pitchType} />
        <div className="flex min-h-6 min-w-0 items-center justify-between gap-2">
          <SportLine
            sport={d.sport}
            label={sport}
            // "Futsal · Futsal" says one thing twice.
            kind={kind.toLocaleLowerCase(locale) === sport.toLocaleLowerCase(locale) ? null : kind}
          />
          {status && (
            <span className="flex max-w-[70%] shrink-0 justify-end" data-card-status>
              <Tag tone={status.tone} dot={status.dot}>
                {status.label}
              </Tag>
            </span>
          )}
        </div>

        {team ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2.5">
            <h3 className="sr-only">{title}</h3>
            <Side crest={<Shield name={d.hostName} className="w-[2.875rem] text-lg" />}>
              <span className={teamName}>{d.hostName}</span>
            </Side>
            <Kickoff time={time} day={day} />
            <Side crest={<Shield name="" side="open" className="w-[2.875rem] text-2xl" />}>
              <span className={cn(teamName, 'text-muted-foreground')}>{t('yourTeam')}</span>
            </Side>
          </div>
        ) : (
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3.5">
            <Kickoff time={time} day={compact ? null : day} />
            <div className="min-w-0 space-y-2">
              <h3 className={cn('mc-title font-bold leading-tight', cancelled && 'line-through')}>
                {d.href ? (
                  // The game's own page (ADR 0053). Not stretched: the card's button keeps its clicks.
                  <Link
                    href={d.href}
                    aria-label={t('viewGameLabel', {
                      venue: d.venue.name || t('venueTbc'),
                      title,
                      when,
                    })}
                    className="underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {title}
                  </Link>
                ) : (
                  title
                )}
              </h3>
              {compact ? (
                <Whereabouts
                  place={place ?? (d.venue.name || t('venueTbc'))}
                  location={d.venue.location}
                >
                  {fits && (
                    <span className="shrink-0 whitespace-pre font-medium text-success" data-fits>
                      <span aria-hidden className="text-muted-foreground">
                        {' · '}
                      </span>
                      {fits}
                    </span>
                  )}
                </Whereabouts>
              ) : (
                d.capacity !== null && (
                  <Seats
                    filled={Math.min(d.slotsFilled, d.capacity)}
                    capacity={d.capacity}
                    label={t('people', { filled: d.slotsFilled, capacity: d.capacity })}
                  />
                )
              )}
            </div>
          </div>
        )}

        {!compact && (
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-trust>
            <span
              aria-hidden
              className="caps grid h-5 min-w-5 shrink-0 place-items-center bg-surface-strong px-0.5 text-xs leading-none tracking-normal text-foreground"
            >
              {team ? monogram(d.hostName) : d.hostName.trim().charAt(0).toUpperCase()}
            </span>
            <span className="truncate">
              {team ? t('hostTeam') : t('hostedBy', { host: d.hostName })}
              {' · '}
              <b className="font-semibold text-foreground">{trustText(d.hostReliability, t)}</b>
            </span>
          </p>
        )}

        {!compact && (
          <div className="flex items-end justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                <span className={cn('truncate', !d.venue.name && 'text-muted-foreground')}>
                  {d.venue.name || t('venueTbc')}
                </span>
                {venueTrust && (
                  <TrustMark
                    trust={venueTrust}
                    label={t(`venueTrust.${venueTrust}`)}
                    className="size-[0.9375rem]"
                  />
                )}
              </p>
              <Whereabouts place={place} location={d.venue.location} className="mt-0.5" />
            </div>
            <Level
              min={d.levelMin}
              max={d.levelMax}
              label={level.label}
              ariaLabel={level.aria}
              fitsLabel={fits}
            />
          </div>
        )}

        {action && (
          <div className="mt-auto pt-0.5">
            <JoinButton {...action} />
          </div>
        )}
        {withAction && !action && held && <div className="mt-auto pt-0.5">{held}</div>}
      </article>
    </div>
  )
}

/** Match cards in a grid; the caller picks the columns for its panel width. */
export function MatchGrid({
  cards,
  now,
  captain,
  compact,
  className,
}: {
  cards: MatchCardData[]
  now: Date
  captain?: Captain | null
  compact?: boolean
  className?: string
}) {
  return (
    <ul className={cn('grid grid-cols-1 gap-3.5', className)}>
      {cards.map((d) => (
        <li key={d.id}>
          <MatchCard d={d} now={now} captain={captain} compact={compact} />
        </li>
      ))}
    </ul>
  )
}
