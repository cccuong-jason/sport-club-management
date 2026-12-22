import type { CSSProperties, ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { Icon, SportIcon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { relativeDay } from '@/lib/kickoff'
import { sportVars } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { NightBadge, type BadgeTone } from './Badge'
import { courtKindOf } from './Court'
import {
  CLOSING_SOON_MS,
  placesLeft,
  reliabilityPercent,
  timeLeft,
  variantOf,
  type MatchCardData,
  type MatchCardVariant,
} from './data'
import {
  Led,
  Level,
  People,
  Shield,
  Slot,
  Stadium,
  TrustMark,
  glyphOf,
  teamName,
  trustKeyOf,
} from './parts'

/*
 * The match card (ADR 0051), in the Floodlight direction (DESIGN.md section 9): a night stadium
 * card that keeps its surface in both themes. One shell, four variants chosen by what the player
 * is looking for; every variant has the same fixed footprint (no layout shift, a mixed list stays
 * coherent). Card v3 (owner, 22 Dec 2026): no money on a card at all (the price and the deposit
 * are on the game's own page); a team match is head to head in three columns, each crest centred
 * over its name; at most one status, a straight pill in the top row; the level as a five-bar
 * signal meter. Everything else (amenities, fee split, gender, reliability details) belongs on
 * the game's own page.
 *
 * `MatchCardCompact` is the small card for Home's rail (three across, a swipe row on a phone);
 * the full card stays on Games. The stage drawings are decorative (aria-hidden); every fact on
 * them is also text on the card.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

// ---------------------------------------------------------------------------
// The one status

type StatusSpec = {
  tone: BadgeTone
  icon?: MaterialSymbol
  label: string
  /** Closing soon: a pulsing dot. */
  dot?: boolean
}

/** "1h20", "45 min" (in the locale): what is left before the post closes. */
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
 * At most one status on a card, straight, the most useful first. A state that ends the search
 * (cancelled, full, waitlist, locked) is the status. Otherwise: how long is left when the post
 * closes within two hours (a pulsing dot), then players still missing (a per-player game).
 * "New" is gone: it does not help a player decide. Fit is not a status: the meter turns lime.
 */
function statusOf(d: MatchCardData, now: Date, t: T): StatusSpec | null {
  switch (d.slotState) {
    case 'cancelled':
      return { tone: 'bad', icon: 'cancel', label: t('badges.cancelled') }
    case 'full':
      return { tone: 'mute', icon: 'check_circle', label: t('badges.full') }
    case 'waitlist':
      return { tone: 'mute', icon: 'pending', label: t('badges.waitlist') }
    case 'locked':
      return { tone: 'ok', icon: 'lock', label: t('badges.locked') }
  }
  const closesIn = d.closesAt ? d.closesAt.getTime() - now.getTime() : null
  if (d.closesAt && closesIn !== null && closesIn > 0 && closesIn <= CLOSING_SOON_MS) {
    const left = leftText(d.closesAt, now, t)
    if (left) return { tone: 'hot', label: t('badges.closingIn', { time: left }), dot: true }
  }
  const left = placesLeft(d)
  if (d.format !== 'team_match' && left !== null && left > 0)
    return { tone: 'fit', icon: 'groups', label: t('badges.missing', { count: left }) }
  return null
}

// ---------------------------------------------------------------------------
// Stages

type StageProps = {
  d: MatchCardData
  t: T
  time: string
  sub: { date: string; end: string }
  reliability: string | null
  title: string
  missing: string
}

/** A side of a head to head: the crest (or the open slot) centred over the name. */
function Side({ crest, children }: { crest: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      {crest}
      {children}
    </div>
  )
}

/**
 * A team waiting for a team, head to head: three columns (`1fr auto 1fr`), the host on the left,
 * the clock in the middle, the opponent or the open slot on the right, each crest centred over
 * its name with clear space between the sides.
 */
function HeadToHead({
  d,
  t,
  time,
  sub,
  reliability,
  compact = false,
}: Pick<StageProps, 'd' | 't' | 'time' | 'sub' | 'reliability'> & { compact?: boolean }) {
  const crest = compact ? 'w-[2.875rem]' : 'w-[2.875rem] card-wide:w-[3.5rem]'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2.5 card-wide:gap-4">
      <Side crest={<Shield name={d.hostName} className={crest} />}>
        <span className={teamName}>{d.hostName}</span>
        {reliability && (
          <span className="inline-flex max-w-full items-center gap-0.5 text-[0.6875rem] text-night-text/90 fl-lift card-narrow:hidden">
            <Icon name="verified_user" className="size-3 shrink-0" />
            <span className="truncate">{reliability}</span>
          </span>
        )}
      </Side>
      <div className="pt-1">
        <Led time={time} sub={sub} compact />
      </div>
      <Side
        crest={
          d.opponentName ? (
            <Shield name={d.opponentName} className={crest} />
          ) : (
            <Slot className={crest} />
          )
        }
      >
        <span className={cn(teamName, !d.opponentName && 'text-signal')}>
          {d.opponentName ?? t('challenger')}
        </span>
      </Side>
    </div>
  )
}

function Scoreboard(p: StageProps) {
  return <HeadToHead {...p} />
}

/** Fixed sides: each side's players, lit or ghosts, either side of the clock. */
function Sides({ d, t, time, sub }: StageProps) {
  const perSide = Math.max(1, Math.floor((d.capacity ?? 2) / 2))
  const inA = Math.min(d.slotsFilled, perSide)
  const inB = Math.min(Math.max(d.slotsFilled - perSide, 0), perSide)
  const glyph = glyphOf(d.sport)
  const size = perSide === 1 ? 'size-8 card-wide:size-12' : 'size-6 card-wide:size-10'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 card-wide:gap-3">
      <div className="flex min-w-0 flex-col items-center gap-1">
        <People glyph={glyph} filled={inA} total={perSide} className={size} />
        <span className={teamName}>{d.hostName}</span>
      </div>
      <Led time={time} sub={sub} compact />
      <div className="flex min-w-0 flex-col items-center gap-1">
        <People glyph={glyph} filled={inB} total={perSide} className={size} />
        <span className={teamName}>{inB < perSide ? t('openSide') : (d.opponentName ?? '')}</span>
      </div>
    </div>
  )
}

/** A group without sides: the clock, the people and a glowing fill bar. */
function Ticket({ d, t, time, sub, title }: StageProps) {
  const capacity = d.capacity ?? 0
  const filled = Math.min(d.slotsFilled, capacity)
  return (
    <div className="flex items-center gap-3 card-wide:gap-4">
      <Led time={time} sub={sub} compact />
      <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
        <h3 className="fl-title fl-lift w-full text-center text-xs font-semibold leading-tight card-wide:text-sm">
          {title}
        </h3>
        {capacity > 0 && capacity <= 12 && (
          <People
            glyph={glyphOf(d.sport)}
            filled={filled}
            total={capacity}
            className="size-3 card-wide:size-5"
          />
        )}
        <span className="h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-night-text/15">
          <span
            className="fl-fill block h-full rounded-full"
            style={{ width: `${capacity ? Math.round((filled / capacity) * 100) : 0}%` }}
          />
        </span>
        <span className="fl-caps fl-lift text-[0.625rem] card-wide:text-[0.6875rem]">
          {t('people', { filled, capacity })}
          {d.format === 'open_session' && ` · ${t('rotating')}`}
        </span>
      </div>
    </div>
  )
}

/** A team short of players: the clock, who is missing (the pitch behind shows where). */
function Lineup({ time, sub, title, missing, t }: StageProps) {
  return (
    <div className="flex items-center gap-3 card-wide:gap-4">
      <Led time={time} sub={sub} compact />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="fl-title fl-lift text-xs font-semibold leading-tight card-wide:text-sm">
          {title}
        </h3>
        {missing && (
          <p className="fl-caps fl-lift line-clamp-2 text-[0.6875rem] text-signal card-wide:text-xs">
            {t('missing', { list: missing })}
          </p>
        )}
      </div>
    </div>
  )
}

const STAGES: Record<MatchCardVariant, (p: StageProps) => ReactNode> = {
  scoreboard: Scoreboard,
  sides: Sides,
  ticket: Ticket,
  lineup: Lineup,
}

// ---------------------------------------------------------------------------
// The card

/** What both card sizes derive from the data, once. */
async function cardModel(d: MatchCardData, now: Date) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const variant = variantOf(d)
  const cancelled = d.slotState === 'cancelled'
  const weekday = formatWeekday(d.startsAt, locale)
  const dayMonth = formatDayMonth(d.startsAt, locale)
  const time = formatTime(d.startsAt, locale)
  const when = `${weekday} ${dayMonth} ${time}`
  const sportKey = `${d.sport}` as Parameters<typeof tSports>[0]
  const sportLabel = tSports.has(sportKey) ? tSports(sportKey) : d.sport
  const kind =
    d.format === 'team_match' && d.pitchType
      ? tGames(`pitchTypes.${d.pitchType}`)
      : t(`formats.${d.format}`)
  const reliable = reliabilityPercent(d.host)
  const where = d.venue.location
  const trust = trustKeyOf(d.venue.status)
  // The clock's caption carries the day: today, tomorrow or the weekday (no separate chip).
  const day = relativeDay(d.startsAt, now)
  const dayWord = day ? t(`ledDay.${day}`) : null
  const title = t(`titles.${d.format}`, { host: d.hostName })
  return {
    t,
    variant,
    court: courtKindOf(d.sport, d.pitchType),
    cancelled,
    time,
    when,
    dayWord,
    weekday,
    dayMonth,
    // "Futsal · Futsal" says one thing twice.
    chip:
      kind.toLocaleLowerCase(locale) === sportLabel.toLocaleLowerCase(locale)
        ? sportLabel
        : `${sportLabel} · ${kind}`,
    title,
    reliability:
      reliable !== null
        ? t('badges.reliability', { percent: reliable })
        : d.host?.lowSample
          ? t('newTeam')
          : null,
    level:
      d.levelMin === d.levelMax
        ? {
            label: t('levelShortOne', { band: d.levelMin }),
            aria: t('level', { band: d.levelMin }),
          }
        : {
            label: t('levelShort', { min: d.levelMin, max: d.levelMax }),
            aria: t('levelRange', { min: d.levelMin, max: d.levelMax }),
          },
    fitsLabel: t('fitsYou'),
    status: statusOf(d, now, t),
    missing: [...new Set(d.neededPositions)]
      .map((p) =>
        t(`positionCount.${p}`, { count: d.neededPositions.filter((x) => x === p).length }),
      )
      .join(' + '),
    href:
      where && !cancelled
        ? `/venues?${new URLSearchParams({
            lat: String(where.lat),
            lng: String(where.lng),
            q: d.venue.name,
          }).toString()}`
        : null,
    trust: trust ? { key: trust, label: t(`venueTrust.${trust}`) } : null,
    sub: {
      date: `${dayWord ?? weekday} · ${dayMonth}`,
      end: t('ledEnd', { end: formatTime(d.endsAt, locale) }),
    },
  }
}

type Model = Awaited<ReturnType<typeof cardModel>>

const wrap = (href: string | null, radius: string) =>
  cn(
    'fl-wrap h-full',
    radius,
    href &&
      'transition-transform duration-fast motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
  )

/**
 * The sport as an icon and its name: no outline (calm), on a soft night fill so the words hold
 * AA under the corner floodlight.
 */
function SportLine({ sport, chip }: { sport: string; chip: string }) {
  return (
    <span className="fl-caps inline-flex h-[1.375rem] min-w-0 items-center gap-1.5 rounded-full bg-night/80 px-2 text-[0.625rem] tracking-[0.06em] text-night-text card-wide:text-[0.6875rem] card-wide:tracking-[0.1em]">
      <SportIcon sport={sport} className="size-3.5 shrink-0" />
      <span className="truncate">{chip}</span>
    </span>
  )
}

/** The venue's name (the card's one link, stretched over it) and its trust mark. */
function VenueLine({ d, m, className }: { d: MatchCardData; m: Model; className?: string }) {
  return (
    <p
      className={cn(
        'fl-lift flex min-w-0 items-center gap-1 text-[0.8125rem] font-semibold leading-tight card-wide:text-sm',
        className,
      )}
    >
      <span className="truncate">
        {m.href ? (
          <Link
            href={m.href}
            aria-label={m.t('viewVenueLabel', {
              venue: d.venue.name,
              title: m.title,
              when: m.when,
            })}
            className="after:absolute after:inset-0 after:z-10 after:content-[''] hover:underline focus-visible:outline-none"
          >
            {d.venue.name}
          </Link>
        ) : (
          <span className={cn(!d.venue.name && 'text-night-muted')}>
            {d.venue.name || m.t('venueTbc')}
          </span>
        )}
      </span>
      {m.trust && (
        <TrustMark
          trust={m.trust.key}
          label={m.trust.label}
          className="size-3.5 card-wide:size-4"
        />
      )}
    </p>
  )
}

function StatusBadge({ m }: { m: Model }) {
  if (!m.status) return null
  return (
    // The status wins the top row: the sport's name truncates first.
    <span className="flex max-w-[70%] shrink-0 justify-end" data-card-status>
      <NightBadge tone={m.status.tone} icon={m.status.icon} dot={m.status.dot} className="min-w-0">
        {m.status.label}
      </NightBadge>
    </span>
  )
}

function Meter({ d, m }: { d: MatchCardData; m: Model }) {
  return (
    <Level
      min={d.levelMin}
      max={d.levelMax}
      label={m.level.label}
      ariaLabel={m.level.aria}
      fits={d.fits === true}
      fitsLabel={m.fitsLabel}
    />
  )
}

export async function MatchCard({ d, now }: { d: MatchCardData; now: Date }) {
  const m = await cardModel(d, now)
  const { t } = m
  const Stage = STAGES[m.variant]
  // Scoreboard and sides name the teams on the stage; the title is for screen readers there.
  const titleOnStage = m.variant === 'ticket' || m.variant === 'lineup'

  return (
    <div className={wrap(m.href, 'rounded-lg')}>
      <article
        aria-label={t('label', { title: m.title, when: m.when })}
        style={sportVars(d.sport) as CSSProperties}
        className="fl-card flex h-[13.5rem] card-wide:h-[16.5rem]"
      >
        <div className={cn('contents', m.cancelled && '[&>.fl-layer]:grayscale')}>
          <Stadium court={m.court} needed={m.variant === 'lineup' ? d.neededPositions : null} />
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2 px-3 pb-2.5 pt-3 card-wide:gap-3 card-wide:px-4 card-wide:pb-3 card-wide:pt-4">
          {!titleOnStage && <h3 className="sr-only">{m.title}</h3>}
          <div className="flex min-w-0 items-center justify-between gap-2">
            <SportLine sport={d.sport} chip={m.chip} />
            <StatusBadge m={m} />
          </div>

          <div className={cn('flex flex-1 flex-col justify-center', m.cancelled && 'grayscale')}>
            <Stage
              d={d}
              t={t}
              time={m.time}
              sub={m.sub}
              reliability={m.reliability}
              title={m.title}
              missing={m.missing}
            />
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <VenueLine d={d} m={m} />
              {d.venue.address && (
                <p className="truncate text-[0.6875rem] text-night-muted">{d.venue.address}</p>
              )}
            </div>
            <Meter d={d} m={m} />
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * The compact card (Home's rail): the sport and the one status on top; a team match head to
 * head (a per-player game: the clock and its title); the venue and the level meter.
 */
export async function MatchCardCompact({ d, now }: { d: MatchCardData; now: Date }) {
  const m = await cardModel(d, now)
  const { t } = m
  const team = m.variant === 'scoreboard'
  const sub = { date: m.dayWord ?? `${m.weekday} · ${m.dayMonth}`, end: '' }
  return (
    <div className={wrap(m.href, 'rounded-2xl')}>
      <article
        aria-label={t('label', { title: m.title, when: m.when })}
        style={sportVars(d.sport) as CSSProperties}
        className="fl-card flex h-[13.5rem] rounded-2xl"
        data-compact
      >
        <div className={cn('contents', m.cancelled && '[&>.fl-layer]:grayscale')}>
          <Stadium court={m.court} needed={null} />
        </div>
        <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2 p-3.5">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <SportLine sport={d.sport} chip={m.chip} />
            <StatusBadge m={m} />
          </div>

          <div className={cn('flex flex-1 flex-col justify-center', m.cancelled && 'grayscale')}>
            {team ? (
              <>
                <h3 className="sr-only">{m.title}</h3>
                <HeadToHead d={d} t={t} time={m.time} sub={sub} reliability={null} compact />
              </>
            ) : (
              <div className="flex items-center gap-3">
                <Led time={m.time} sub={sub} compact />
                <h3 className="fl-title fl-lift min-w-0 text-[0.8125rem] font-semibold leading-tight">
                  {m.title}
                </h3>
              </div>
            )}
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1">
              <VenueLine d={d} m={m} />
            </div>
            <Meter d={d} m={m} />
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * Compact cards in a row: three across on a wide screen, a swipe row on a phone (each card
 * about four fifths of the screen, snapping), so the next card peeks in.
 */
export function MatchRail({
  cards,
  now,
  label,
}: {
  cards: MatchCardData[]
  now: Date
  label: string
}) {
  return (
    <ul
      aria-label={label}
      className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:snap-none sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 xl:grid-cols-3 [&::-webkit-scrollbar]:hidden"
    >
      {cards.map((d) => (
        <li key={d.id} className="w-[82%] shrink-0 snap-start sm:w-auto">
          <MatchCardCompact d={d} now={now} />
        </li>
      ))}
    </ul>
  )
}

/** Match cards in a grid; the caller picks the columns for its panel width. */
export function MatchGrid({
  cards,
  now,
  className,
}: {
  cards: MatchCardData[]
  now: Date
  className?: string
}) {
  return (
    <ul className={cn('grid grid-cols-1 gap-3 sm:gap-4', className)}>
      {cards.map((d) => (
        <li key={d.id}>
          <MatchCard d={d} now={now} />
        </li>
      ))}
    </ul>
  )
}
