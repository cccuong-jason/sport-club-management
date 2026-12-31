import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import { HELD_STATUS, HeldLink, type HeldState } from '@/components/games/JoinedAction'
import { expectedOutcome, undoIsFree } from '@/components/games/quick-join'
import { Link } from '@/i18n/routing'
import { districtNumber, formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { formatVnd } from '@/lib/money'
import { DateBlock } from '@/components/layout/parts'
import { CalmCard } from './CalmCard'
import { factsOf, levelOf, sayOf, type MatchT as T } from './card-text'
import { CardRow } from './CardRow'
import { CLOSING_SOON_MS, isTeamMatch, placesLeft, timeLeft, type MatchCardData } from './data'
import { Distance } from './Distance'
import { GameAction, type GameCount } from './GameAction'
import { GameCard } from './GameCard'
import { JoinButton, type JoinButtonProps } from './JoinButton'
import { TrustMark, trustKeyOf } from './parts'

/*
 * The game card's data, words and action (ADR 0059; DESIGN.md section 9); GameCard draws it. Money
 * is never on the card: the confirm step says it.
 */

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

/** The shirts and the count on the button. A match between teams has two places: the two teams. */
function countOf(d: MatchCardData, canJoin: boolean, t: T): GameCount {
  if (isTeamMatch(d)) {
    const agreed = d.slotState === 'full' || d.slotState === 'locked'
    const unit = t('card.teams')
    return { taken: agreed ? 2 : 1, capacity: 2, mine: canJoin ? 'next' : null, unit }
  }
  const { slotsFilled: taken, capacity } = d
  const unit = t('card.people')
  if (d.myPlace === 'confirmed') return { taken, capacity, mine: 'in', unit }
  // An offered place is already kept for the viewer, though its shirt still waits for their yes.
  if (d.myPlace === 'offered')
    return { taken: Math.max(0, taken - 1), capacity, mine: 'next', unit, kept: true }
  const room = capacity === null || taken < capacity
  const next = room && (canJoin || d.myPlace === 'requested')
  return { taken, capacity, mine: next ? 'next' : null, unit }
}

/** What stands at the bottom when there is nothing to press. */
function stateText(d: MatchCardData, t: T): string {
  if (d.slotState === 'cancelled') return t('status.cancelled')
  if (d.slotState === 'full' || d.slotState === 'locked') return t(`status.${d.slotState}`)
  const left = placesLeft(d)
  if (left !== null) return t(left > 0 ? 'status.placesLeft' : 'status.full', { count: left })
  return t('card.open')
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
      label: t('card.accept'),
      name: `${t('cta.accept', { team: m.captain.name })}, ${m.title}, ${m.when}`,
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
    joinMode === 'request'
      ? t('cta.request')
      : waits
        ? t('cta.waitlist')
        : t(placesLeft(d) === 1 ? 'card.last' : 'cta.join')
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
}

/** What a card says and does, in the viewer's language. */
async function describe(
  d: MatchCardData,
  now: Date,
  {
    captain,
    withAction,
    counted = true,
  }: {
    captain: Captain | null
    withAction: boolean
    /** The shirts are on the button. */ counted?: boolean
  },
) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const sportKey = d.sport as Parameters<typeof tSports>[0]
  const team = isTeamMatch(d)
  const title = team
    ? t('titles.team_match', { host: d.hostName })
    : (d.note ?? t(`titles.${d.format}`, { host: d.hostName }))
  const time = formatTime(d.startsAt, locale)
  const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
  const word = dayWord(d.startsAt, now)
  const when = `${date} ${time}`
  const venue = d.venue.name || t('venueTbc')
  const venueTrust = trustKeyOf(d.venue.status)
  const districtNo = d.venue.district && districtNumber(d.venue.district)
  const district = districtNo ? t('district', { number: districtNo }) : d.venue.district
  const action = withAction ? actionOf(d, { t, title, when, captain, now, locale }) : null
  const places = countOf(d, action !== null, t)
  const count = counted ? places : undefined
  const closes = d.closesAt && d.closesAt.getTime() - now.getTime() <= CLOSING_SOON_MS
  const left = closes && action && leftText(d.closesAt!, now, t)
  // How long is left stands on the button it is about.
  const closing = left && (
    <span data-closing>
      <Icon upright name="wait" />
      {t(team ? 'status.closingMatch' : 'status.closingGame', { time: left })}
    </span>
  )
  // Known before the place is taken, so it comes before how long is left (ADR 0053).
  const late =
    action?.target.kind === 'game' &&
    action.target.outcome === 'confirmed' &&
    !undoIsFree('confirmed', action.target.leaveFreeUntil, now)
  const held = withAction && d.myPlace && d.myPlace in HELD_STATUS && (d.myPlace as HeldState)

  return {
    t,
    locale,
    places,
    sport: tSports.has(sportKey) ? tSports(sportKey) : d.sport,
    format: d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`),
    time,
    day: word ? t(`day.${word}`) : date,
    district,
    label: t('label', { title, when }),
    title: d.href ? (
      // The game's own page (ADR 0053). Not stretched: the card's button keeps its clicks.
      <Link
        href={d.href}
        aria-label={t('viewGameLabel', { venue, title, when })}
        className="underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
      >
        {title}
      </Link>
    ) : (
      title
    ),
    venue: (
      <>
        {venue}
        {venueTrust && (
          <TrustMark
            trust={venueTrust}
            label={t(`venueTrust.${venueTrust}`)}
            className="ml-1 size-4 align-[-0.15em]"
          />
        )}
      </>
    ),
    action: action ? (
      <JoinButton
        {...action}
        count={count}
        note={late ? <span data-late>{t('card.leaveLate')}</span> : closing}
      />
    ) : held && d.href ? (
      // A game the viewer holds a place in: its state and the way to its page (#55).
      <HeldLink
        href={d.href}
        state={held}
        status={t(`status.${HELD_STATUS[held]}`)}
        name={`${t('viewGame')}: ${title}, ${when}`}
        count={count}
      />
    ) : (
      <p className="game-action" data-state={d.slotState}>
        <GameAction count={count}>{stateText(d, t)}</GameAction>
      </p>
    ),
  }
}

export async function MatchCard({
  d,
  now,
  captain = null,
  compact = false,
  withAction = true,
}: CardProps) {
  const c = await describe(d, now, { captain, withAction })
  const { t } = c
  // A game that takes nobody any more wants no positions.
  const wants = d.slotState === 'open' || d.slotState === 'almost_full'
  const facts = factsOf(
    {
      kind: c.format,
      fillIn: d.format === 'fill_in',
      openPositions: wants ? d.openPositions : [],
      hostReliability: d.hostReliability,
    },
    t,
  )
  return (
    <GameCard
      aria-label={c.label}
      sport={d.sport}
      sportName={c.sport}
      day={compact ? null : c.day}
      title={c.title}
      time={c.time}
      cancelled={d.slotState === 'cancelled'}
      venue={{
        name: c.venue,
        note: c.district,
        // Worked out on the device.
        side: d.venue.location && <Distance {...d.venue.location} figure />,
      }}
      level={{ title: t('card.level.label'), ...levelOf(d, t) }}
      facts={facts}
    >
      {c.action}
    </GameCard>
  )
}

/** The same game as a calm panel, for the pages with a few of them (Home, the end of the first questions). */
export async function CalmMatchCard({ d, now }: Pick<CardProps, 'd' | 'now'>) {
  const [c, tLead] = await Promise.all([
    describe(d, now, { captain: null, withAction: true, counted: false }),
    getTranslations('Lead.game'),
  ])
  const { t, locale, places } = c
  const wants = d.slotState === 'open' || d.slotState === 'almost_full'
  const cancelled = d.slotState === 'cancelled'
  return (
    <CalmCard
      aria-label={c.label}
      cancelled={cancelled}
      day={
        <DateBlock
          date={d.startsAt}
          locale={locale}
          now={now}
          state={cancelled ? 'past' : d.myPlace === 'confirmed' ? 'accepted' : undefined}
        />
      }
      time={c.time}
      title={c.title}
      place={
        <>
          {c.venue}
          {c.district && (
            <>
              , <span className="whitespace-nowrap">{c.district}</span>
            </>
          )}
          {d.venue.location && <Distance {...d.venue.location} separator=", " long />}
        </>
      }
      say={sayOf(
        {
          ...d,
          sport: c.sport.toLocaleLowerCase(),
          wanted: wants ? d.openPositions.map((p) => t(`positions.${p}`).toLocaleLowerCase()) : [],
        },
        tLead,
        locale,
      )}
      count={places}
      countLabel={t('card.places', {
        taken: places.taken + (places.kept ? 1 : 0),
        capacity: places.capacity ?? 0,
      })}
      you={t('card.you')}
    >
      {c.action}
    </CalmCard>
  )
}

/** The card's action or state alone, where a screen keeps it in reach (the Games sheet). */
export async function MatchAction({ d, now, captain = null, withAction = true }: CardProps) {
  return (await describe(d, now, { captain, withAction })).action
}

/** Match cards side by side: four on a desktop, a sideways scroll on a phone. */
export function MatchGrid({
  cards,
  now,
  captain,
  compact,
  label,
}: {
  cards: MatchCardData[]
  now: Date
  captain?: Captain | null
  compact?: boolean
  label?: string
}) {
  return (
    <CardRow label={label}>
      {cards.map((d) => (
        <li key={d.id}>
          <MatchCard d={d} now={now} captain={captain} compact={compact} />
        </li>
      ))}
    </CardRow>
  )
}
