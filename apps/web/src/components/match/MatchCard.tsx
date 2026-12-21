import type { CSSProperties, ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { Icon, SportIcon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatWeekday } from '@/lib/format'
import { SHOW_DEPOSIT } from '@/lib/features'
import { relativeDay } from '@/lib/kickoff'
import { formatVnd, formatVndCompact } from '@/lib/money'
import { sportVars } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { NightBadge, type BadgeTone, type Sticker } from './Badge'
import { compactUnits } from './CompactVnd'
import { courtKindOf } from './Court'
import {
  CLOSING_SOON_MS,
  NEW_POST_MS,
  placesLeft,
  reliabilityPercent,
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
 * coherent). The card answers six things only: sport, when, where, who against whom, level and
 * price. A top row (the sport), the stage (the variant, with the kick-off clock), the venue row
 * (venue and its trust mark, level, at most one status, the price). A per-player price tears off
 * as a ticket stub. Everything else (amenities, fee split, gender, reliability details) belongs
 * on the game's own page. Money is compact ("150K"); detail pages show the full amount.
 *
 * `MatchCardCompact` is the small card for Home's rail (three across, a swipe row on a phone);
 * the full card stays on Games. The stage drawings are decorative (aria-hidden); every fact on
 * them is also text on the card.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/** Places left at or under this read as last places (a sticker). */
const LAST_PLACES = 2

// ---------------------------------------------------------------------------
// The one status

type StatusSpec = {
  tone: BadgeTone
  /** None for "new": Material's glyph spells NEW in English. */
  icon?: MaterialSymbol
  label: string
  sticker?: Sticker
  pulse?: boolean
}

/**
 * At most one status on a card, the most useful first. A state that ends the search (cancelled,
 * full, waitlist, locked) is the status. Otherwise: closing soon, then players still missing
 * (a per-player game), then new. Fit is not a status: the level band turns lime instead.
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
  if (closesIn !== null && closesIn > 0 && closesIn <= CLOSING_SOON_MS)
    return {
      tone: 'hot',
      icon: 'bolt',
      label: t('badges.closingSoon'),
      sticker: 'sun',
      pulse: true,
    }
  const left = placesLeft(d)
  if (d.format !== 'team_match' && left !== null && left > 0)
    return left <= LAST_PLACES || d.slotState === 'almost_full'
      ? {
          tone: 'gold',
          icon: 'groups',
          label: t('badges.missing', { count: left }),
          sticker: 'mint',
        }
      : { tone: 'warn', icon: 'groups', label: t('badges.missing', { count: left }) }
  const age = now.getTime() - d.postedAt.getTime()
  if (age >= 0 && age < NEW_POST_MS)
    return { tone: 'info', label: t('badges.new'), sticker: 'paper' }
  return null
}

// ---------------------------------------------------------------------------
// Stages

type StageProps = {
  d: MatchCardData
  t: T
  time: string
  sub: { date: string; end: string }
  levelLabel: string
  fitsLabel: string
  reliability: string | null
  title: string
  missing: string
}

/** A team waiting for a team: two crests and the clock between them. */
function Scoreboard({ d, t, time, sub, levelLabel, fitsLabel, reliability }: StageProps) {
  const crest = 'w-10 card-wide:w-[3.25rem]'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 card-wide:gap-3">
      <div className="flex min-w-0 flex-col items-center gap-1">
        <Shield name={d.hostName} className={crest} />
        <span className={teamName}>{d.hostName}</span>
        {reliability && (
          <span className="inline-flex max-w-full items-center gap-0.5 text-[0.6875rem] text-night-text/90 fl-lift card-narrow:hidden">
            <Icon name="verified_user" className="size-3 shrink-0" />
            <span className="truncate">{reliability}</span>
          </span>
        )}
      </div>
      <Led time={time} sub={sub} />
      <div className="flex min-w-0 flex-col items-center gap-1">
        {d.opponentName ? (
          <Shield name={d.opponentName} className={crest} />
        ) : (
          <Slot className={crest} />
        )}
        <span className={teamName}>{d.opponentName ?? t('challenger')}</span>
        <span className="flex max-w-full justify-center card-narrow:hidden">
          <Level
            min={d.levelMin}
            max={d.levelMax}
            label={levelLabel}
            fits={d.fits === true}
            fitsLabel={fitsLabel}
          />
        </span>
      </div>
    </div>
  )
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
  const [t, tGames, tSports, locale, units] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
    compactUnits(),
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
  const person = d.format !== 'team_match'
  // A zero team share (the host pays the pitch) reads as no fee, not as 0 VND.
  const price = person ? d.pricePerPerson : d.teamShare || null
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
    levelLabel:
      d.levelMin === 1 && d.levelMax === 5
        ? t('anyLevel')
        : d.levelMin === d.levelMax
          ? t('level', { band: d.levelMin })
          : t('levelRange', { min: d.levelMin, max: d.levelMax }),
    fitsLabel: t('badges.fits'),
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
    person,
    price,
    priceText: price !== null ? formatVndCompact(price, units) : null,
    priceFull: price !== null ? formatVnd(price) : null,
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

/** The sport and format: an icon and words, no outline. */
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

/** "150K" in metal on screen, the full amount for screen readers. */
function Price({ m, className }: { m: Model; className: string }) {
  if (!m.priceText) return null
  return (
    <p className={cn('fl-metal-text whitespace-nowrap leading-none', className)}>
      <span aria-hidden>{m.priceText}</span>
      <span className="sr-only">{m.priceFull}</span>
    </p>
  )
}

function StatusBadge({ m }: { m: Model }) {
  if (!m.status) return null
  return (
    <NightBadge
      tone={m.status.tone}
      icon={m.status.icon}
      sticker={m.status.sticker}
      pulse={m.status.pulse}
      className="min-w-0"
    >
      {m.status.label}
    </NightBadge>
  )
}

export async function MatchCard({ d, now }: { d: MatchCardData; now: Date }) {
  const m = await cardModel(d, now)
  const { t } = m
  const Stage = STAGES[m.variant]
  // Scoreboard and sides name the teams on the stage; the title is for screen readers there.
  const titleOnStage = m.variant === 'ticket' || m.variant === 'lineup'
  const caption =
    'fl-caps text-[0.625rem] leading-tight text-night-muted card-wide:text-[0.6875rem]'

  return (
    <div className={wrap(m.href, 'rounded-lg')}>
      <article
        aria-label={t('label', { title: m.title, when: m.when })}
        style={sportVars(d.sport) as CSSProperties}
        className={cn('fl-card flex h-[13.5rem] card-wide:h-[16.5rem]', m.person && 'fl-ticket')}
      >
        <div className={cn('contents', m.cancelled && '[&>.fl-layer]:grayscale')}>
          <Stadium court={m.court} needed={m.variant === 'lineup' ? d.neededPositions : null} />
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2 px-3 pb-2.5 pt-3 card-wide:gap-3 card-wide:px-4 card-wide:pb-3 card-wide:pt-4">
          {!titleOnStage && <h3 className="sr-only">{m.title}</h3>}
          <div className="flex min-w-0">
            <SportLine sport={d.sport} chip={m.chip} />
          </div>

          <div className={cn('flex flex-1 flex-col justify-center', m.cancelled && 'grayscale')}>
            <Stage
              d={d}
              t={t}
              time={m.time}
              sub={m.sub}
              levelLabel={m.levelLabel}
              fitsLabel={m.fitsLabel}
              reliability={m.reliability}
              title={m.title}
              missing={m.missing}
            />
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <VenueLine d={d} m={m} />
              {/* A narrow card puts the status beside the level (it has no room for a third
                  row); a wide one stacks it under. */}
              <div className="flex min-w-0 items-center gap-2 card-wide:flex-col card-wide:items-start card-wide:gap-1">
                <p className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] text-night-muted">
                  <span
                    className={cn('flex min-w-0', m.variant === 'scoreboard' && 'card-wide:hidden')}
                  >
                    <Level
                      min={d.levelMin}
                      max={d.levelMax}
                      label={m.levelLabel}
                      fits={d.fits === true}
                      fitsLabel={m.fitsLabel}
                      inline
                    />
                  </span>
                  {d.venue.address && (
                    <span className="truncate card-narrow:hidden">{d.venue.address}</span>
                  )}
                </p>
                {m.status && (
                  <div className="flex min-w-0 shrink-0 py-0.5 pl-0.5" data-card-status>
                    <StatusBadge m={m} />
                  </div>
                )}
              </div>
            </div>
            {!m.person && (
              <div className="shrink-0 text-right">
                {m.priceText ? (
                  <Price m={m} className="text-[1.55rem] card-wide:text-[2rem]" />
                ) : (
                  <p className="fl-caps max-w-[7.5rem] text-[0.6875rem] leading-tight text-night-text">
                    {t('price.none')}
                  </p>
                )}
                <p className={cn(caption, 'mt-1')}>{t('price.team')}</p>
                {SHOW_DEPOSIT && d.depositAmount > 0 && (
                  <p className={caption}>{t('deposit', { amount: formatVnd(d.depositAmount) })}</p>
                )}
              </div>
            )}
          </div>
        </div>

        {m.person && (
          <div className="fl-stub relative z-10 flex shrink-0 flex-col items-center justify-center gap-1 px-2 text-center text-night-text">
            <p className="fl-caps text-[0.625rem] tracking-[0.18em] card-wide:text-[0.6875rem]">
              {t('price.person')}
            </p>
            {m.priceText ? (
              <p className="fl-lift whitespace-nowrap font-heading text-lg leading-none card-wide:text-[1.75rem]">
                <span aria-hidden>{m.priceText}</span>
                <span className="sr-only">{m.priceFull}</span>
              </p>
            ) : (
              <p className="fl-caps text-[0.6875rem] leading-tight">{t('price.personNone')}</p>
            )}
          </div>
        )}
      </article>
    </div>
  )
}

/**
 * The compact card (Home's rail): the sport and the one status on top; the crests and clock
 * (or the clock and the title, for a per-player game); the host; the venue, the level and the
 * price. No stub: a per-player price says "per person" under it.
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
            {m.status && (
              <span className="flex min-w-0 shrink" data-card-status>
                <StatusBadge m={m} />
              </span>
            )}
          </div>

          <div
            className={cn(
              'flex flex-1 flex-col justify-center gap-1.5',
              m.cancelled && 'grayscale',
            )}
          >
            {team ? (
              <>
                <h3 className="sr-only">{m.title}</h3>
                <div className="flex items-center justify-center gap-3">
                  <Shield name={d.hostName} className="w-9" />
                  <Led time={m.time} sub={sub} compact />
                  {d.opponentName ? (
                    <Shield name={d.opponentName} className="w-9" />
                  ) : (
                    <Slot className="w-9" />
                  )}
                </div>
                <p className={cn(teamName, 'line-clamp-1 text-left')}>{d.hostName}</p>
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
            <div className="min-w-0 flex-1 space-y-1">
              <VenueLine d={d} m={m} />
              <p className="flex min-w-0 text-[0.6875rem] text-night-muted">
                <Level
                  min={d.levelMin}
                  max={d.levelMax}
                  label={m.levelLabel}
                  fits={d.fits === true}
                  fitsLabel={m.fitsLabel}
                  inline
                />
              </p>
            </div>
            <div className="shrink-0 text-right">
              {m.priceText ? (
                <Price m={m} className="text-[1.45rem]" />
              ) : (
                <p className="fl-caps max-w-[6rem] text-[0.6875rem] leading-tight text-night-text">
                  {m.person ? t('price.personNone') : t('price.none')}
                </p>
              )}
              <p className="fl-caps mt-1 text-[0.625rem] leading-tight text-night-muted">
                {m.person ? t('price.person') : t('price.team')}
              </p>
            </div>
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
