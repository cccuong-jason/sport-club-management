import type { CSSProperties, ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { GlyphIcon, Icon, SportIcon, type Glyph } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatVnd, formatWeekday } from '@/lib/format'
import { SHOW_DEPOSIT } from '@/lib/features'
import { relativeDay } from '@/lib/kickoff'
import { BAND_BG, monogram, sportVars } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { NightBadge, type BadgeTone, type Sticker } from './Badge'
import { COURT_SIZE, Court, courtKindOf, type CourtKind } from './Court'
import {
  CLOSING_SOON_MS,
  FIELD_POSITIONS,
  NEW_POST_MS,
  placesLeft,
  reliabilityPercent,
  variantOf,
  type FieldPosition,
  type MatchCardData,
  type MatchCardVariant,
} from './data'

/*
 * The match card (ADR 0051), in the Floodlight direction (DESIGN.md section 9): a night stadium
 * card that keeps its surface in both themes. One shell, four variants chosen by what the player
 * is looking for; every variant has the same fixed footprint (no layout shift, a mixed list stays
 * coherent). The card answers six things only: sport, when, where, who against whom, level and
 * price. A top row (the sport), the stage (the variant, with the kick-off clock), the venue row
 * (venue and its trust mark, level, at most one status, the price). A per-player price tears off
 * as a ticket stub. Everything else (amenities, fee split, gender, reliability details) belongs
 * on the game's own page.
 *
 * The stage drawings are decorative (aria-hidden); every fact on them is also text on the card.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

const BANDS = [1, 2, 3, 4, 5] as const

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

/**
 * Venue trust from core as one small mark after the venue name, labelled for screen readers;
 * unverified venues get nothing.
 */
async function VenueTrust({ status }: { status: MatchCardData['venue']['status'] }) {
  if (!status || status === 'unverified') return null
  const t = await getTranslations('Match.venueTrust')
  const [colour, icon, key]: [
    string,
    MaterialSymbol,
    'verified' | 'multiSource' | 'possiblyClosed',
  ] =
    status === 'possibly_closed'
      ? ['text-glow-warn', 'warning', 'possiblyClosed']
      : status === 'multi_source'
        ? ['text-night-muted', 'done_all', 'multiSource']
        : ['text-glow-ok', 'verified', 'verified']
  return (
    <span
      role="img"
      aria-label={t(key)}
      title={t(key)}
      className={cn('inline-flex shrink-0', colour)}
    >
      <Icon name={icon} className="size-3.5 card-wide:size-4" />
    </span>
  )
}

// ---------------------------------------------------------------------------
// Parts of the stage

/** Our own metallic shield with the team's monogram. */
function Shield({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('fl-shield', className)} aria-hidden>
      <span className="fl-shield-metal" />
      <span className="fl-shield-face" />
      <span className="fl-shield-mark text-base card-wide:text-xl">{monogram(name)}</span>
    </span>
  )
}

const SHIELD_PATH =
  'M32 1 41 6h17a2 2 0 0 1 2 2v29c0 16-13 27-28 34C17 64 4 53 4 37V8a2 2 0 0 1 2-2h17Z'

/** The open slot: the same shield, dashed and glowing, a "?" that breathes. */
function Slot({ className }: { className?: string }) {
  return (
    <span className={cn('fl-slot relative grid aspect-[64/72] place-items-center', className)}>
      <svg viewBox="0 0 64 72" aria-hidden focusable="false" className="absolute inset-0 size-full">
        <path
          d={SHIELD_PATH}
          className="fill-signal/[0.06] stroke-current"
          strokeWidth={2}
          strokeDasharray="5 3.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        aria-hidden
        className="fl-slot-mark fl-pulse relative -mt-[8%] text-2xl card-wide:text-3xl"
      >
        ?
      </span>
    </span>
  )
}

/**
 * The kick-off clock: lit digits in a housing; under them the day (today, tomorrow or the weekday),
 * the date and, on a wide card, the end time.
 */
function Led({
  time,
  sub,
  compact = false,
}: {
  time: string
  sub: { date: string; end: string }
  compact?: boolean
}) {
  return (
    <span className="fl-led flex flex-col items-center px-2.5 pb-1 pt-1.5 card-wide:px-3">
      <span
        className={cn(
          'fl-led-digits relative',
          compact
            ? 'text-[1.4rem] card-wide:text-[2.1rem]'
            : 'text-[1.8rem] card-wide:text-[2.5rem]',
        )}
      >
        {time}
      </span>
      <span className="fl-caps relative mt-1 whitespace-nowrap text-[0.625rem] tracking-[0.12em] text-led-dim card-wide:text-[0.6875rem]">
        {sub.date}
        <span className="card-narrow:hidden"> · {sub.end}</span>
      </span>
    </span>
  )
}

/**
 * Five pips, the post's bands lit in their band colour, and the level in words. When the level
 * fits the viewer's team the band and words turn lime, with a check and a spoken "fits" (colour
 * is never the only signal); there is no separate fit badge.
 */
function Level({
  min,
  max,
  label,
  fits = false,
  fitsLabel,
  inline = false,
}: {
  min: number
  max: number
  label: string
  fits?: boolean
  fitsLabel: string
  /** In the venue row: no pips on a phone, and the words may truncate. */
  inline?: boolean
}) {
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1.5', inline && 'shrink')}
      data-fits={fits || undefined}
    >
      <span className={cn('flex shrink-0 gap-0.5', inline && 'card-narrow:hidden')} aria-hidden>
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'h-1 w-2 rounded-full card-wide:w-2.5',
              b >= min && b <= max ? (fits ? 'bg-signal' : BAND_BG[b]) : 'bg-night-text/20',
            )}
          />
        ))}
      </span>
      <span
        className={cn(
          'inline-flex min-w-0 items-center gap-0.5 whitespace-nowrap text-[0.6875rem] font-semibold',
          fits ? 'text-signal' : 'text-night-muted',
        )}
      >
        {fits && <Icon name="check_circle" className="size-3 shrink-0" />}
        <span className={cn(inline && 'truncate')}>{label}</span>
        {fits && <span className="sr-only">, {fitsLabel}</span>}
      </span>
    </span>
  )
}

const teamName =
  'fl-caps fl-lift line-clamp-2 w-full break-words text-center text-[0.6875rem] leading-tight tracking-[0.05em] card-wide:text-[0.8125rem] card-wide:tracking-[0.1em]'

const RACKET = new Set(['badminton', 'pickleball', 'tennis', 'table_tennis'])
const glyphOf = (sport: string): Glyph => (RACKET.has(sport) ? 'personRacket' : 'personStanding')

/** A row of players: lit for a taken place, a dim ghost for an open one. */
function People({
  glyph,
  filled,
  total,
  className,
}: {
  glyph: Glyph
  filled: number
  total: number
  className?: string
}) {
  return (
    <span className={cn('flex justify-center gap-0.5', total > 2 && 'flex-wrap')} aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <GlyphIcon
          key={i}
          name={glyph}
          className={cn(className, i < filled ? 'fl-person' : 'fl-ghost')}
        />
      ))}
    </span>
  )
}

/** Lines of a formation per pitch: goalkeeper, defence, midfield, attack. */
const FORMATION: Partial<Record<CourtKind, readonly [number, number, number, number]>> = {
  football_11: [1, 4, 4, 2],
  football_7: [1, 2, 3, 1],
  football_5: [1, 2, 1, 1],
  futsal: [1, 2, 1, 1],
}
const LINE_X = [0.07, 0.28, 0.52, 0.76] as const

/** A team short of players, drawn on the pitch: players lit, missing positions as lime rings. */
function Formation({ court, needed }: { court: CourtKind; needed: FieldPosition[] }) {
  const lines = FORMATION[court]
  if (!lines) return null
  const { l, w } = COURT_SIZE[court]
  const r = w * 0.06
  const missing = new Map<FieldPosition, number>()
  for (const p of needed) missing.set(p, (missing.get(p) ?? 0) + 1)
  return (
    <>
      {FIELD_POSITIONS.map((pos, li) => {
        const n = lines[li]!
        const open = Math.min(missing.get(pos) ?? 0, n)
        return Array.from({ length: n }, (_, i) => {
          const cx = l * LINE_X[li]!
          const cy = (w * (i + 1)) / (n + 1)
          return i >= n - open ? (
            <circle
              key={`${pos}-${i}`}
              cx={cx}
              cy={cy}
              r={r * 1.4}
              strokeWidth={2.5}
              strokeDasharray="3 2"
              vectorEffect="non-scaling-stroke"
              className="fill-signal/20 stroke-signal"
            />
          ) : (
            <g key={`${pos}-${i}`}>
              <circle cx={cx} cy={cy} r={r * 1.3} className="fill-glow-people/30" />
              <circle cx={cx} cy={cy} r={r * 0.7} className="fill-night-text" />
            </g>
          )
        })
      })}
    </>
  )
}

/**
 * The night stadium behind the card: the sport's surface in perspective (its real court lines,
 * a lineup's formation on it), two beams and their lamps, the vignette and the grain.
 */
function Stadium({ court, needed }: { court: CourtKind | null; needed: FieldPosition[] | null }) {
  const grass = court !== null && court.startsWith('football')
  return (
    <div className="fl-layer" aria-hidden>
      <div className="fl-plane" data-surface={grass ? 'grass' : 'floor'}>
        {court && (
          <Court
            kind={court}
            className={cn(
              'absolute inset-x-[7%] inset-y-[10%]',
              grass ? 'text-transparent' : 'text-[hsl(var(--fl-lit)/0.55)]',
            )}
          >
            {needed && <Formation court={court} needed={needed} />}
          </Court>
        )}
      </div>
      <div className="fl-beam" data-side="l" />
      <div className="fl-beam" data-side="r" />
      <div className="fl-layer fl-vignette" />
      <div className="fl-layer fl-grain" />
      <div className="fl-lamp" data-side="l" />
      <div className="fl-lamp" data-side="r" />
    </div>
  )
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
        <span className="card-narrow:hidden">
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

export async function MatchCard({ d, now }: { d: MatchCardData; now: Date }) {
  const [t, tGames, tSports, locale] = await Promise.all([
    getTranslations('Match'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const variant = variantOf(d)
  const court = courtKindOf(d.sport, d.pitchType)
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
  // "Futsal · Futsal" says one thing twice.
  const chip =
    kind.toLocaleLowerCase(locale) === sportLabel.toLocaleLowerCase(locale)
      ? sportLabel
      : `${sportLabel} · ${kind}`
  const title = t(`titles.${d.format}`, { host: d.hostName })
  const reliable = reliabilityPercent(d.host)
  const reliability =
    reliable !== null
      ? t('badges.reliability', { percent: reliable })
      : d.host?.lowSample
        ? t('newTeam')
        : null
  const levelLabel =
    d.levelMin === 1 && d.levelMax === 5
      ? t('anyLevel')
      : d.levelMin === d.levelMax
        ? t('level', { band: d.levelMin })
        : t('levelRange', { min: d.levelMin, max: d.levelMax })
  const fitsLabel = t('badges.fits')
  const status = statusOf(d, now, t)
  const missing = [...new Set(d.neededPositions)]
    .map((p) => t(`positionCount.${p}`, { count: d.neededPositions.filter((x) => x === p).length }))
    .join(' + ')
  const where = d.venue.location
  const href =
    where && !cancelled
      ? `/venues?${new URLSearchParams({
          lat: String(where.lat),
          lng: String(where.lng),
          q: d.venue.name,
        }).toString()}`
      : null
  const person = d.format !== 'team_match'
  // A zero team share (the host pays the pitch) reads as no fee, not as 0 VND.
  const price = person ? d.pricePerPerson : d.teamShare || null
  const priceText = price !== null ? formatVnd(price) : null
  const Stage = STAGES[variant]
  // The clock's caption carries the day: today, tomorrow or the weekday (no separate chip).
  const day = relativeDay(d.startsAt, now)
  const sub = {
    date: `${day ? t(`ledDay.${day}`) : weekday} · ${dayMonth}`,
    end: t('ledEnd', { end: formatTime(d.endsAt, locale) }),
  }
  // Scoreboard and sides name the teams on the stage; the title is for screen readers there.
  const titleOnStage = variant === 'ticket' || variant === 'lineup'
  const caption =
    'fl-caps text-[0.625rem] leading-tight text-night-muted card-wide:text-[0.6875rem]'

  return (
    <div
      className={cn(
        'fl-wrap h-full rounded-lg',
        href &&
          'transition-transform duration-fast motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
      )}
    >
      <article
        aria-label={t('label', { title, when })}
        style={sportVars(d.sport) as CSSProperties}
        className={cn('fl-card flex h-[13.5rem] card-wide:h-[16.5rem]', person && 'fl-ticket')}
      >
        <div className={cn('contents', cancelled && '[&>.fl-layer]:grayscale')}>
          <Stadium court={court} needed={variant === 'lineup' ? d.neededPositions : null} />
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2 px-3 pb-2.5 pt-3 card-wide:gap-3 card-wide:px-4 card-wide:pb-3 card-wide:pt-4">
          {!titleOnStage && <h3 className="sr-only">{title}</h3>}
          <div className="flex min-w-0">
            <span className="fl-chip fl-caps inline-flex h-[1.375rem] min-w-0 items-center gap-1.5 rounded-[0.2rem] px-2 text-[0.625rem] tracking-[0.06em] text-night-text card-wide:text-[0.6875rem] card-wide:tracking-[0.1em]">
              <SportIcon sport={d.sport} className="size-3.5 shrink-0" />
              <span className="truncate">{chip}</span>
            </span>
          </div>

          <div className={cn('flex flex-1 flex-col justify-center', cancelled && 'grayscale')}>
            <Stage
              d={d}
              t={t}
              time={time}
              sub={sub}
              levelLabel={levelLabel}
              fitsLabel={fitsLabel}
              reliability={reliability}
              title={title}
              missing={missing}
            />
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="fl-lift flex min-w-0 items-center gap-1 text-[0.8125rem] font-semibold leading-tight card-wide:text-sm">
                <span className="truncate">
                  {href ? (
                    <Link
                      href={href}
                      aria-label={t('viewVenueLabel', { venue: d.venue.name, title, when })}
                      className="after:absolute after:inset-0 after:z-10 after:content-[''] hover:underline focus-visible:outline-none"
                    >
                      {d.venue.name}
                    </Link>
                  ) : (
                    <span className={cn(!d.venue.name && 'text-night-muted')}>
                      {d.venue.name || t('venueTbc')}
                    </span>
                  )}
                </span>
                <VenueTrust status={d.venue.status} />
              </p>
              <p className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] text-night-muted">
                <span
                  className={cn('flex min-w-0', variant === 'scoreboard' && 'card-wide:hidden')}
                >
                  <Level
                    min={d.levelMin}
                    max={d.levelMax}
                    label={levelLabel}
                    fits={d.fits === true}
                    fitsLabel={fitsLabel}
                    inline
                  />
                </span>
                {d.venue.address && (
                  <span className="truncate card-narrow:hidden">{d.venue.address}</span>
                )}
              </p>
              {status && (
                <div className="flex min-w-0 py-0.5 pl-0.5" data-card-status>
                  <NightBadge
                    tone={status.tone}
                    icon={status.icon}
                    sticker={status.sticker}
                    pulse={status.pulse}
                    className="min-w-0"
                  >
                    {status.label}
                  </NightBadge>
                </div>
              )}
            </div>
            {!person && (
              <div className="shrink-0 text-right">
                {priceText ? (
                  <p className="fl-metal-text whitespace-nowrap text-[1.55rem] leading-none card-wide:text-[2rem]">
                    {priceText}
                  </p>
                ) : (
                  <p className="fl-caps max-w-[7.5rem] text-[0.6875rem] leading-tight text-night-text">
                    {t('price.none')}
                  </p>
                )}
                <p className={cn(caption, 'mt-1')}>{t('price.team')}</p>
                {SHOW_DEPOSIT && (
                  <p className={caption}>
                    {d.depositAmount > 0
                      ? t('deposit', { amount: formatVnd(d.depositAmount) })
                      : t('noDeposit')}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {person && (
          <div className="fl-stub relative z-10 flex shrink-0 flex-col items-center justify-center gap-1 px-2 text-center text-night-text">
            <p className="fl-caps text-[0.625rem] tracking-[0.18em] card-wide:text-[0.6875rem]">
              {t('price.person')}
            </p>
            {priceText ? (
              <p
                className={cn(
                  'fl-lift whitespace-nowrap font-heading leading-none',
                  priceText.length > 8
                    ? 'text-[0.95rem] card-wide:text-[1.45rem]'
                    : 'text-lg card-wide:text-[1.75rem]',
                )}
              >
                {priceText}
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
