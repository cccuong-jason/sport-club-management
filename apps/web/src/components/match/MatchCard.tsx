import { MapPin, UserRound } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { HELD_STATUS, HeldLink, type HeldState } from '@/components/games/JoinedAction'
import { expectedOutcome } from '@/components/games/quick-join'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { districtNumber, formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { formatVnd } from '@/lib/money'
import { durationText, initialOf, levelPhrase, levelText, type MatchT as T } from './card-text'
import { CardRow } from './CardRow'
import { CLOSING_SOON_MS, isTeamMatch, placesLeft, timeLeft, type MatchCardData } from './data'
import { Distance } from './Distance'
import { GameAction, type GameCount } from './GameAction'
import { Figure, GameCard } from './GameCard'
import { JoinButton, type JoinButtonProps } from './JoinButton'
import { TrustMark, trustKeyOf } from './parts'
import { Shirts, type Places } from './Shirts'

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
function placesOf(d: MatchCardData, canJoin: boolean): Places {
  if (isTeamMatch(d)) {
    const agreed = d.slotState === 'full' || d.slotState === 'locked'
    return { taken: agreed ? 2 : 1, capacity: 2, mine: canJoin ? 'next' : null }
  }
  const { slotsFilled: taken, capacity } = d
  if (d.myPlace === 'confirmed') return { taken, capacity, mine: 'in' }
  // An offered place is already kept for the viewer; a request or a join has one to go to.
  if (d.myPlace === 'offered') return { taken: Math.max(0, taken - 1), capacity, mine: 'next' }
  const room = capacity === null || taken < capacity
  return { taken, capacity, mine: room && (canJoin || d.myPlace === 'requested') ? 'next' : null }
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
  { captain, withAction }: { captain: Captain | null; withAction: boolean },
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
  const places = placesOf(d, action !== null)
  const count: GameCount = {
    // A place kept for the viewer counts, though its shirt still waits for their yes.
    taken: d.myPlace === 'offered' ? places.taken + 1 : places.taken,
    capacity: places.capacity,
    mine: places.mine === 'in',
    unit: t(team ? 'card.teams' : 'card.people'),
  }
  const closes = d.closesAt && d.closesAt.getTime() - now.getTime() <= CLOSING_SOON_MS
  const left = closes && action && leftText(d.closesAt!, now, t)
  const held = withAction && d.myPlace && d.myPlace in HELD_STATUS && (d.myPlace as HeldState)

  return {
    t,
    sport: tSports.has(sportKey) ? tSports(sportKey) : d.sport,
    format: d.pitchType ? tGames(`pitchTypes.${d.pitchType}`) : t(`formats.${d.format}`),
    time,
    day: word ? t(`day.${word}`) : date,
    end: formatTime(d.endsAt, locale),
    district,
    places,
    placesLabel:
      places.capacity === null
        ? t('card.held', { taken: places.taken })
        : t(team ? 'card.sides' : 'card.places', {
            taken: places.taken,
            capacity: places.capacity,
          }),
    // How long is left stands where the host's role is, once it matters.
    closing: left ? (
      <span data-closing>
        <span
          aria-hidden
          data-dot
          className="blink mr-1.5 inline-block size-1.5 rounded-full bg-warning align-middle"
        />
        {t(team ? 'status.closingMatch' : 'status.closingGame', { time: left })}
      </span>
    ) : null,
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
      <JoinButton {...action} count={count} />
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
  const h = d.hostReliability
  return (
    <GameCard
      aria-label={c.label}
      sport={d.sport}
      sportName={c.sport}
      day={compact ? null : c.day}
      title={c.title}
      time={c.time}
      cancelled={d.slotState === 'cancelled'}
      places={c.places}
      placesLabel={c.placesLabel}
      you={t('card.you')}
      host={{
        name: d.hostName,
        initial: initialOf(d.hostName),
        note: c.closing ?? t(isTeamMatch(d) ? 'card.host.team' : 'card.host.role'),
        side:
          h.kind === 'rate' ? (
            <Figure value={`${h.percent}%`} unit={t('card.host.onTime')} />
          ) : (
            <small>{t(h.kind === 'new' ? 'card.host.new' : 'card.host.neverCancelled')}</small>
          ),
      }}
      venue={{
        name: c.venue,
        note: t('card.until', { start: c.time, end: c.end }),
        // Worked out on the device; the district stands in until then.
        side: d.venue.location ? (
          <Distance
            {...d.venue.location}
            figure
            fallback={c.district && <small>{c.district}</small>}
          />
        ) : (
          c.district && <small>{c.district}</small>
        ),
      }}
      facts={[
        {
          label: t('card.level.label'),
          value: <span data-fits={d.levelGap === 0 || undefined}>{levelText(d, t)}</span>,
        },
        { label: t('card.format'), value: c.format },
        { label: t('card.length'), value: durationText(d.startsAt, d.endsAt, t) },
      ]}
    >
      {c.action}
    </GameCard>
  )
}

/** The card's action or state alone, where a screen keeps it in reach (the Games sheet). */
export async function MatchAction({ d, now, captain = null, withAction = true }: CardProps) {
  return (await describe(d, now, { captain, withAction })).action
}

/** The chosen game's card on Home's map: the same facts and action, small. */
export async function MatchPick({ d, now }: { d: MatchCardData; now: Date }) {
  const c = await describe(d, now, { captain: null, withAction: true })
  return (
    <article
      aria-label={c.label}
      style={sportStyle(d.sport)}
      data-match-pick
      className="match-pick"
    >
      <SportBall sport={d.sport} size={122} />
      <p className="match-pick-sport">{c.sport}</p>
      <p className="match-pick-time">{c.time}</p>
      <h3>{c.title}</h3>
      <Shirts places={c.places} label={c.placesLabel} you={c.t('card.you')} />
      <ul>
        <li>
          <MapPin aria-hidden />
          <span className="min-w-0 truncate">{c.venue}</span>
          {d.venue.location && (
            <span className="-ml-2 shrink-0">
              <Distance {...d.venue.location} separator=", " />
            </span>
          )}
        </li>
        <li>
          <UserRound aria-hidden />
          <span className="min-w-0 truncate">
            {c.format}, {levelPhrase(d, c.t)}
          </span>
        </li>
      </ul>
      {c.action}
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
