import type { CSSProperties, ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import { GlyphIcon, Icon, SportIcon, type Glyph } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatVnd, formatWeekday } from '@/lib/format'
import { kickoffCountdown, type Countdown } from '@/lib/kickoff'
import { BAND_BG, monogram, sportVars } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { NightBadge, type BadgeTone, type Sticker } from './Badge'
import { COURT_SIZE, Court, courtKindOf, type CourtKind } from './Court'
import {
  FIELD_POSITIONS,
  LONG_STANDING_HOST_MATCHES,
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
 * coherent): a top row (sport, kick-off urgency), the stage (the variant), the venue row (venue,
 * trust, at most three badges, the price). A per-player price tears off as a ticket stub.
 *
 * The stage drawings are decorative (aria-hidden); every fact on them is also text on the card.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

const BANDS = [1, 2, 3, 4, 5] as const

/**
 * Badges shown before "+N": up to three. How many fit is the card's width, not the screen's
 * (a card in Home's side column is narrower than one on Games), so CSS container queries pick
 * one, two or three (`.fl-b*`, `.fl-more-*` in floodlight.css; a ticket stub takes its share).
 */
const MAX_BADGES = 3

/** Places left at or under this read as last places (a sticker). */
const LAST_PLACES = 2

// ---------------------------------------------------------------------------
// Badges

type BadgeSpec = {
  key: string
  tone: BadgeTone
  /** None for "new": Material's glyph spells NEW in English. */
  icon?: MaterialSymbol
  label: string
  sticker?: Sticker
}

const GENDER_ICON = { men: 'man', women: 'woman', mixed: 'wc' } as const
const AMENITY_ICON = {
  roof: 'roofing',
  parking: 'local_parking',
  shower: 'shower',
  bibs: 'apparel',
  water: 'water_full',
} as const

/**
 * Badges backed by data, most important first: places and state, news, fit, people, cost, trust,
 * amenities. The card shows the first few and folds the rest into "+N".
 */
function badgesFor(d: MatchCardData, variant: MatchCardVariant, now: Date, t: T): BadgeSpec[] {
  const out: BadgeSpec[] = []
  const left = placesLeft(d)
  switch (d.slotState) {
    case 'open':
      if (left !== null)
        out.push({
          key: 'slots',
          tone: 'warn',
          icon: 'groups',
          label: t('badges.placesLeft', { count: left }),
          sticker: left <= LAST_PLACES ? 'mint' : undefined,
        })
      break
    case 'almost_full':
      out.push({
        key: 'slots',
        tone: 'gold',
        icon: 'hourglass_top',
        label: t('badges.almostFull', { count: left ?? 0 }),
        sticker: 'mint',
      })
      break
    case 'full':
      out.push({ key: 'slots', tone: 'mute', icon: 'check_circle', label: t('badges.full') })
      break
    case 'waitlist':
      out.push({ key: 'slots', tone: 'mute', icon: 'pending', label: t('badges.waitlist') })
      break
    case 'locked':
      out.push({ key: 'slots', tone: 'ok', icon: 'lock', label: t('badges.locked') })
      break
    case 'cancelled':
      out.push({ key: 'slots', tone: 'bad', icon: 'cancel', label: t('badges.cancelled') })
      break
  }
  const age = now.getTime() - d.postedAt.getTime()
  if (age >= 0 && age < NEW_POST_MS && d.slotState !== 'cancelled')
    out.push({
      key: 'new',
      tone: 'info',
      label: t('badges.new'),
      sticker: 'paper',
    })
  if (d.fits) out.push({ key: 'fits', tone: 'fit', icon: 'how_to_reg', label: t('badges.fits') })
  if (d.levelMin === 1 && d.levelMax < 5)
    out.push({ key: 'beginners', tone: 'fit', icon: 'star', label: t('badges.beginners') })
  if (d.format === 'open_session')
    out.push({ key: 'rotating', tone: 'info', icon: 'swap_horiz', label: t('badges.rotating') })
  if (d.genderMix)
    out.push({
      key: 'gender',
      tone: 'mute',
      icon: GENDER_ICON[d.genderMix],
      label: t(`badges.gender.${d.genderMix}`),
    })
  if (d.format === 'team_match' && d.teamShare !== null)
    out.push({
      key: 'split',
      tone: 'mute',
      icon: d.feeSplit === 'split_even' ? 'call_split' : 'payments',
      label: t(`badges.split.${d.feeSplit}`),
    })
  // The scoreboard shows the team's reliability under its crest already.
  const reliable = reliabilityPercent(d.host)
  if (reliable !== null && variant !== 'scoreboard')
    out.push({
      key: 'reliability',
      tone: 'ok',
      icon: 'verified_user',
      label: t('badges.reliability', { percent: reliable }),
    })
  if (d.host && d.host.matches >= LONG_STANDING_HOST_MATCHES)
    out.push({
      key: 'standing',
      tone: 'gold',
      icon: 'workspace_premium',
      label: t('badges.longStanding'),
    })
  if (d.depositPaid)
    out.push({ key: 'deposit', tone: 'ok', icon: 'paid', label: t('badges.depositPaid') })
  for (const a of d.amenities)
    out.push({
      key: `amenity-${a}`,
      tone: 'mute',
      icon: AMENITY_ICON[a],
      label: t(`badges.amenities.${a}`),
    })
  return out
}

/**
 * At most three badges (two on a phone), the rest behind "+N": a native popover (no script),
 * opened by a button above the card's stretched link.
 */
function BadgeRow({ badges, id, t }: { badges: BadgeSpec[]; id: string; t: T }) {
  if (badges.length === 0) return null
  return (
    <>
      <ul className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden py-0.5 pl-0.5">
        {badges.slice(0, MAX_BADGES).map((b, i) => (
          <li key={b.key} className={cn('min-w-0 shrink', `fl-b${i + 1}`)}>
            <NightBadge tone={b.tone} icon={b.icon} sticker={b.sticker}>
              {b.label}
            </NightBadge>
          </li>
        ))}
        {[1, 2, 3].map(
          (shown) =>
            badges.length > shown && (
              <li key={shown} className={cn('shrink-0', `fl-more-${shown}`)}>
                <button
                  type="button"
                  popoverTarget={id}
                  aria-label={t('moreBadges', { count: badges.length - shown })}
                  className="fl-chip relative z-20 inline-flex h-[1.375rem] items-center rounded-[0.2rem] px-1.5 text-[0.6875rem] font-bold leading-none hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                >
                  +{badges.length - shown}
                </button>
              </li>
            ),
        )}
      </ul>
      <div id={id} popover="auto" className="fl-popover p-4">
        <div className="mb-3 flex items-center justify-between gap-4">
          <p className="fl-caps text-xs">{t('allBadges')}</p>
          <button
            type="button"
            popoverTarget={id}
            popoverTargetAction="hide"
            aria-label={t('close')}
            className="grid size-7 place-items-center rounded text-night-muted hover:text-night-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          >
            <Icon name="close" />
          </button>
        </div>
        <ul className="flex flex-wrap gap-2">
          {badges.map((b) => (
            <li key={b.key}>
              <NightBadge tone={b.tone} icon={b.icon} sticker={b.sticker}>
                {b.label}
              </NightBadge>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

/** Kick-off urgency: a pulsing sticker within hours, a lit chip today or tomorrow, plain later. */
function TimeBadge({ countdown, label }: { countdown: Countdown; label: string }) {
  if (countdown.key === 'hours')
    return (
      <NightBadge tone="hot" icon="bolt" sticker="sun" pulse>
        {label}
      </NightBadge>
    )
  const [tone, icon]: [BadgeTone, MaterialSymbol] =
    countdown.key === 'tonight'
      ? ['fit', 'nightlight']
      : countdown.key === 'days'
        ? ['mute', 'schedule']
        : ['fit', 'event']
  return (
    <NightBadge tone={tone} icon={icon}>
      {label}
    </NightBadge>
  )
}

/** Venue trust from core as glowing text by the venue name; unverified venues get nothing. */
async function VenueTrust({ status }: { status: MatchCardData['venue']['status'] }) {
  if (!status || status === 'unverified') return null
  const t = await getTranslations('Venues.status')
  const [colour, icon]: [string, MaterialSymbol] =
    status === 'possibly_closed'
      ? ['text-glow-warn', 'warning']
      : status === 'multi_source'
        ? ['text-night-muted', 'done_all']
        : ['text-glow-ok', 'verified']
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-0.5 font-semibold', colour)}>
      <Icon name={icon} className="size-3 shrink-0" />
      <span className="truncate">{t(status)}</span>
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

/** The kick-off clock: lit digits in a housing, the day and end time under them. */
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

/** Five pips, the post's bands lit in their band colour, and the level in words. */
function Level({
  min,
  max,
  label,
  inline = false,
}: {
  min: number
  max: number
  label: string
  /** In the venue row: no pips on a phone, and the words may truncate. */
  inline?: boolean
}) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', inline && 'shrink')}>
      <span className={cn('flex shrink-0 gap-0.5', inline && 'card-narrow:hidden')} aria-hidden>
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'h-1 w-2 rounded-full card-wide:w-2.5',
              b >= min && b <= max ? BAND_BG[b] : 'bg-night-text/20',
            )}
          />
        ))}
      </span>
      <span
        className={cn(
          'whitespace-nowrap text-[0.6875rem] font-semibold text-night-muted',
          inline && 'truncate',
        )}
      >
        {label}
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
  reliability: string | null
  title: string
  missing: string
}

/** A team waiting for a team: two crests and the clock between them. */
function Scoreboard({ d, t, time, sub, levelLabel, reliability }: StageProps) {
  const crest = 'w-10 card-wide:w-[3.25rem]'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 card-wide:gap-3">
      <div className="flex min-w-0 flex-col items-center gap-1">
        <Shield name={d.hostName} className={crest} />
        <span className={teamName}>{d.hostName}</span>
        {reliability && (
          <span className="inline-flex items-center gap-0.5 text-[0.6875rem] text-night-text/90 fl-lift card-narrow:hidden">
            <Icon name="verified_user" className="size-3" />
            {reliability}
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
          <Level min={d.levelMin} max={d.levelMax} label={levelLabel} />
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

let popoverSeq = 0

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
  const countdown = cancelled ? null : kickoffCountdown(d.startsAt, now)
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
  const badges = badgesFor(d, variant, now, t)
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
  // Server-rendered once: a per-render id is stable between the HTML and the RSC payload.
  const popoverId = `fl-badges-${d.id}-${(popoverSeq = (popoverSeq + 1) % 1_000_000)}`
  const Stage = STAGES[variant]
  const sub = {
    date: `${weekday} ${dayMonth}`,
    end: t('ledEnd', { end: formatTime(d.endsAt, locale) }),
  }
  // Scoreboard and sides name the teams on the stage; the title is for screen readers there.
  const titleOnStage = variant === 'ticket' || variant === 'lineup'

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
          <div className="flex items-center justify-between gap-2">
            <span className="fl-chip fl-caps inline-flex h-[1.375rem] min-w-0 items-center gap-1.5 rounded-[0.2rem] px-2 text-[0.625rem] tracking-[0.06em] text-night-text card-wide:text-[0.6875rem] card-wide:tracking-[0.1em]">
              <SportIcon sport={d.sport} className="size-3.5 shrink-0" />
              <span className="truncate">{chip}</span>
            </span>
            {countdown ? (
              <TimeBadge
                countdown={countdown}
                label={tGames(`countdown.${countdown.key}`, { count: countdown.count })}
              />
            ) : cancelled ? (
              <NightBadge tone="bad" icon="cancel">
                {t('badges.cancelled')}
              </NightBadge>
            ) : null}
          </div>

          <div className={cn('flex flex-1 flex-col justify-center', cancelled && 'grayscale')}>
            <Stage
              d={d}
              t={t}
              time={time}
              sub={sub}
              levelLabel={levelLabel}
              reliability={reliability}
              title={title}
              missing={missing}
            />
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="fl-lift truncate text-[0.8125rem] font-semibold leading-tight card-wide:text-sm">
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
              </p>
              <p className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] text-night-muted">
                <VenueTrust status={d.venue.status} />
                <span
                  className={cn('flex min-w-0', variant === 'scoreboard' && 'card-wide:hidden')}
                >
                  <Level min={d.levelMin} max={d.levelMax} label={levelLabel} inline />
                </span>
                {d.venue.address && (
                  <span className="truncate card-narrow:hidden">{d.venue.address}</span>
                )}
              </p>
              <BadgeRow badges={badges} id={popoverId} t={t} />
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
                <p className="fl-caps mt-1 text-[0.625rem] leading-tight text-night-muted card-wide:text-[0.6875rem]">
                  {t('price.team')}
                </p>
                <p className="fl-caps text-[0.625rem] leading-tight text-night-muted card-wide:text-[0.6875rem]">
                  {d.depositAmount > 0
                    ? t('deposit', { amount: formatVnd(d.depositAmount) })
                    : t('noDeposit')}
                </p>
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
