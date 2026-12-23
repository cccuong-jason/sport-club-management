import { MapPin, ShieldCheck, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import type { HostReliability } from '@scm/contract'
import { HELD_STATUS, JoinedAction, type HeldState } from '@/components/games/JoinedAction'
import { expectedOutcome } from '@/components/games/quick-join'
import { SportBall, SportCourt, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { districtNumber, formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { formatVnd } from '@/lib/money'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import { CardRow } from './CardRow'
import { Distance } from './Distance'
import { CLOSING_SOON_MS, isTeamMatch, placesLeft, timeLeft, type MatchCardData } from './data'
import { JoinButton, type JoinButtonProps } from './JoinButton'
import { TrustMark, trustKeyOf } from './parts'

/*
 * The match card (ADR 0059; DESIGN.md section 9). The sport's court across the top with the sport
 * and the format on it, the ball over its curved edge; then the time, the title, three facts
 * (venue and distance, the host's reliability, the level in words) and one button that says how
 * many places are left. Every card is the same size. No money (the confirm step says it).
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

type Status = { label: string; /** Closes soon. */ dot?: boolean }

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
function statusOf(d: MatchCardData, now: Date, t: T): Status | null {
  if (d.slotState === 'cancelled') return { label: t('status.cancelled') }
  switch (d.myPlace) {
    case 'confirmed':
      return { label: t('status.joined') }
    case 'offered':
      return { label: t('status.offered') }
    case 'waitlisted':
      return { label: t('status.waitlisted') }
    case 'requested':
      return { label: t('status.requested') }
  }
  switch (d.slotState) {
    case 'full':
      return { label: t('status.full') }
    case 'waitlist':
      return { label: t('status.waitlist') }
    case 'locked':
      return { label: t('status.locked') }
  }
  if (d.closesAt && d.closesAt.getTime() - now.getTime() <= CLOSING_SOON_MS) {
    const time = leftText(d.closesAt, now, t)
    if (time) return { dot: true, label: t('status.closing', { time }) }
  }
  const left = placesLeft(d)
  return left ? { label: t('status.placesLeft', { count: left }) } : null
}

/** The host and whether they keep what they post: "Lan, shows up 96%". */
const hostText = (host: string, h: HostReliability, t: T) =>
  h.kind === 'rate'
    ? t('card.host.onTime', { host, percent: h.percent })
    : t(`card.host.${h.kind === 'new' ? 'new' : 'neverCancelled'}`, { host })

/** The level in words, next to the viewer's own when it is known. */
function levelText(d: MatchCardData, t: T): string {
  if (d.levelMin <= 1 && d.levelMax >= 5) return t('card.level.any')
  const gap = d.levelGap
  if (gap === 0) return t(isTeamMatch(d) ? 'card.level.fitsTeam' : 'card.level.fits')
  if (gap !== null) {
    if (gap > 0) return t(gap === 1 ? 'card.level.bitAbove' : 'card.level.above')
    return t(gap === -1 ? 'card.level.bitBelow' : 'card.level.below')
  }
  return d.levelMin === d.levelMax
    ? t('card.level.one', { band: d.levelMin })
    : t('card.level.range', { min: d.levelMin, max: d.levelMax })
}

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
  /** The heading above already says the day, so the card leaves it out. */
  compact?: boolean
  /** False on the game's own page, where the place panel holds the actions. */
  withAction?: boolean
  /** For a visitor without an account: the button leads here (given the game's page). */
  visitorHref?: (href: string) => string
}

/** What the button says on its right: places left or the time left; never "Full". */
const actionNote = (status: Status | null, d: MatchCardData): Status | null =>
  d.slotState === 'open' || d.slotState === 'almost_full' ? status : null

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li>
      {icon}
      {children}
    </li>
  )
}

export async function MatchCard({
  d,
  now,
  captain = null,
  compact = false,
  withAction = true,
  visitorHref,
}: CardProps) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const sportKey = d.sport as Parameters<typeof tSports>[0]
  const sport = tSports.has(sportKey) ? tSports(sportKey) : d.sport
  const kind = d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`)
  const title = isTeamMatch(d)
    ? t('titles.team_match', { host: d.hostName })
    : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const when = `${date} ${time}`
  const status = statusOf(d, now, t)
  const venue = d.venue.name || t('venueTbc')
  const venueTrust = trustKeyOf(d.venue.status)
  const districtNo = d.venue.district && districtNumber(d.venue.district)
  const district = districtNo ? t('district', { number: districtNo }) : d.venue.district
  const { ball } = sportArt(d.sport)
  const action = withAction ? actionOf(d, { t, title, when, captain, now, locale }) : null
  // A game the viewer holds a place in: its state and the way to its page (#55).
  const held = withAction && d.myPlace && d.myPlace in HELD_STATUS && d.href

  return (
    <article
      aria-label={t('label', { title, when })}
      style={sportStyle(d.sport)}
      data-match-card
      className="match-card"
    >
      <SportCourt sport={d.sport} />
      {ball && <SportBall sport={d.sport} size={ball.onCard[2]} onCard />}
      <p className="match-card-top">
        <b>{sport}</b>
        {/* "Futsal, Futsal" says one thing twice. */}
        {kind.toLocaleLowerCase(locale) !== sport.toLocaleLowerCase(locale) && <span>{kind}</span>}
      </p>

      <p className="flex items-baseline justify-between gap-3">
        <span className="match-card-time" data-kickoff>
          {time}
        </span>
        {!compact && (
          <span className="truncate text-sm font-medium">{word ? t(`day.${word}`) : date}</span>
        )}
      </p>
      <h3 className={cn('match-card-title', d.slotState === 'cancelled' && 'line-through')}>
        {d.href && !visitorHref ? (
          // The game's own page (ADR 0053). Not stretched: the card's button keeps its clicks.
          <Link
            href={d.href}
            aria-label={t('viewGameLabel', { venue, title, when })}
            className="underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {title}
          </Link>
        ) : (
          title
        )}
      </h3>
      <ul className="match-card-facts">
        <Fact icon={<MapPin aria-hidden />}>
          <span className="flex min-w-0 items-center">
            <span className="truncate">{venue}</span>
            {venueTrust && (
              <TrustMark
                trust={venueTrust}
                label={t(`venueTrust.${venueTrust}`)}
                className="ml-1 size-4"
              />
            )}
            {d.venue.location ? (
              <Distance {...d.venue.location} separator=", " fallback={district} />
            ) : (
              district && <span className="shrink-0 whitespace-pre">, {district}</span>
            )}
          </span>
        </Fact>
        <Fact icon={<ShieldCheck aria-hidden />}>
          <span className="truncate" data-trust>
            {hostText(d.hostName, d.hostReliability, t)}
          </span>
        </Fact>
        <Fact icon={<UserRound aria-hidden />}>
          <span className="truncate" data-fits={d.levelGap === 0 || undefined}>
            {levelText(d, t)}
          </span>
        </Fact>
      </ul>

      {action && visitorHref && d.href ? (
        <Link href={visitorHref(d.href)} className="btn btn-tone w-full">
          <span>{action.label}</span>
          <span className="sr-only">: {action.name}</span>
          <small data-card-status>{status?.label}</small>
        </Link>
      ) : action ? (
        <div>
          <JoinButton {...action} onCard note={actionNote(status, d)} />
        </div>
      ) : held ? (
        <JoinedAction
          href={d.href!}
          state={d.myPlace as HeldState}
          status={t(`status.${HELD_STATUS[d.myPlace as HeldState]}`)}
          view={t('viewGame')}
          name={`${title}, ${when}`}
        />
      ) : (
        status && (
          <p className="match-card-state" data-card-status>
            {status.label}
          </p>
        )
      )}
    </article>
  )
}

/** Match cards side by side: four on a desktop, a sideways scroll on a phone. */
export function MatchGrid({
  cards,
  now,
  captain,
  compact,
  label,
  visitorHref,
}: {
  cards: MatchCardData[]
  now: Date
  captain?: Captain | null
  compact?: boolean
  label?: string
  visitorHref?: CardProps['visitorHref']
}) {
  return (
    <CardRow label={label}>
      {cards.map((d) => (
        <li key={d.id}>
          <MatchCard
            d={d}
            now={now}
            captain={captain}
            compact={compact}
            visitorHref={visitorHref}
          />
        </li>
      ))}
    </CardRow>
  )
}
