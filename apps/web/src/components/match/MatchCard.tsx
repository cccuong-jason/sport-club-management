import { getLocale, getTranslations } from 'next-intl/server'
import { GlyphIcon, GlyphShape, Icon, SportIcon, type Glyph } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { labelClass } from '@/components/layout/page'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatVnd, formatWeekday } from '@/lib/format'
import { kickoffCountdown, type Countdown } from '@/lib/kickoff'
import { BAND_BG, monogram, sportColours } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { Badge, type BadgeTone } from './Badge'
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
 * The match card (ADR 0051): one shell, four variants chosen by what the player is looking for.
 * Every variant has the same footprint: a header strip (sport chip and kick-off urgency), a stage
 * of the same height (the variant's drawing), the facts (title, when, where, level, badges) and a
 * footer (price, fit, the one action that works today). A mixed list stays coherent.
 *
 * The stage is decorative (aria-hidden): every fact on it is also in the text below it.
 */

type T = Awaited<ReturnType<typeof getTranslations<'Match'>>>

const BANDS = [1, 2, 3, 4, 5] as const

/** Five segments, the post's bands filled in their band colour. */
function LevelScale({ min, max, label }: { min: number; max: number; label: string }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 pr-1">
      <span className="flex gap-0.5" aria-hidden>
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'h-2 w-3 rounded-full',
              b >= min && b <= max ? BAND_BG[b] : 'bg-muted-foreground/25',
            )}
          />
        ))}
      </span>
      <span className="text-xs font-semibold tabular-nums">{label}</span>
    </span>
  )
}

/** Kick-off urgency on the strip: coral within hours, lime today or tomorrow, plain later. */
function TimeBadge({ countdown, label }: { countdown: Countdown; label: string }) {
  const [tone, icon]: [BadgeTone, MaterialSymbol] =
    countdown.key === 'hours'
      ? ['hot', 'bolt']
      : countdown.key === 'tonight'
        ? ['fit', 'nightlight']
        : countdown.key === 'days'
          ? ['mute', 'schedule']
          : ['fit', 'event']
  return (
    <Badge tone={tone} icon={icon} onBand>
      {label}
    </Badge>
  )
}

type BadgeSpec = { key: string; tone: BadgeTone; icon: MaterialSymbol; label: string }

const GENDER_ICON = { men: 'man', women: 'woman', mixed: 'wc' } as const
const AMENITY_ICON = {
  roof: 'roofing',
  parking: 'local_parking',
  shower: 'shower',
  bibs: 'apparel',
  water: 'water_full',
} as const

/** Badges backed by data, in reading order: places, news, fit, people, cost, trust, amenities. */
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
        })
      break
    case 'almost_full':
      out.push({
        key: 'slots',
        tone: 'gold',
        icon: 'hourglass_top',
        label: t('badges.almostFull', { count: left ?? 0 }),
      })
      break
    case 'full':
      out.push({ key: 'slots', tone: 'mute', icon: 'check_circle', label: t('badges.full') })
      break
    case 'waitlist':
      out.push({ key: 'slots', tone: 'mute', icon: 'pending', label: t('badges.waitlist') })
      break
    case 'locked':
      out.push({ key: 'slots', tone: 'mute', icon: 'lock', label: t('badges.locked') })
      break
    case 'cancelled':
      out.push({ key: 'slots', tone: 'bad', icon: 'cancel', label: t('badges.cancelled') })
      break
  }
  const age = now.getTime() - d.postedAt.getTime()
  if (age >= 0 && age < NEW_POST_MS && d.slotState !== 'cancelled')
    out.push({ key: 'new', tone: 'info', icon: 'fiber_new', label: t('badges.new') })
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
  if (d.pricePerPerson !== null)
    out.push({
      key: 'split',
      tone: 'mute',
      icon: 'confirmation_number',
      label: t('badges.split.per_person'),
    })
  else if (d.format === 'team_match' && d.teamShare !== null)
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

/** Venue trust from core, next to the venue name; unverified venues get nothing. */
async function VenueTrust({ status }: { status: MatchCardData['venue']['status'] }) {
  if (!status || status === 'unverified') return null
  const t = await getTranslations('Venues.status')
  const [tone, icon]: [BadgeTone, MaterialSymbol] =
    status === 'possibly_closed'
      ? ['warn', 'warning']
      : status === 'multi_source'
        ? ['mute', 'done_all']
        : ['ok', 'verified']
  return (
    <Badge tone={tone} icon={icon}>
      {t(status)}
    </Badge>
  )
}

// ---------------------------------------------------------------------------
// Stages

const STAGE = 'relative h-36 overflow-hidden text-family-foreground'

/** The court behind a stage, faint, or none for a sport without a drawing. */
function Backdrop({ court, colour }: { court: CourtKind | null; colour: string }) {
  if (!court) return null
  return (
    <span className="absolute inset-3 opacity-35">
      <Court kind={court} className={cn('h-full w-full', colour)} />
    </span>
  )
}

function Scoreboard({
  d,
  court,
  colours,
  time,
  date,
  reliability,
  t,
}: {
  d: MatchCardData
  court: CourtKind | null
  colours: ReturnType<typeof sportColours>
  time: string
  date: string
  reliability: string | null
  t: T
}) {
  return (
    <div className={cn(STAGE, colours.deep)} aria-hidden>
      <Backdrop court={court} colour={colours.court} />
      <div className="relative grid h-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3">
        <div className="flex min-w-0 flex-col items-center gap-1 text-center">
          <span
            className={cn(
              'grid size-11 place-items-center rounded-md bg-family-foreground font-heading text-lg',
              colours.court,
            )}
          >
            {monogram(d.hostName)}
          </span>
          <span className="w-full truncate text-xs font-bold uppercase">{d.hostName}</span>
          {reliability && (
            <span className="inline-flex items-center gap-0.5 text-xs text-family-foreground/85">
              <Icon name="verified_user" className="size-3" />
              {reliability}
            </span>
          )}
        </div>
        <div className="flex flex-col items-center">
          <span className="rounded-md bg-family-foreground/10 px-3 py-1.5 font-heading text-4xl leading-none tabular-nums text-action ring-1 ring-inset ring-family-foreground/25">
            {time}
          </span>
          <span className="mt-1.5 text-xs font-bold uppercase tracking-[0.1em] text-family-foreground/85">
            {date}
          </span>
        </div>
        <div className="flex min-w-0 flex-col items-center gap-1 text-center">
          {d.opponentName ? (
            <span
              className={cn(
                'grid size-11 place-items-center rounded-md bg-family-foreground font-heading text-lg',
                colours.court,
              )}
            >
              {monogram(d.opponentName)}
            </span>
          ) : (
            <span className="grid size-11 place-items-center rounded-md border-2 border-dashed border-family-foreground/75 font-heading text-xl">
              ?
            </span>
          )}
          <span className="w-full truncate text-xs font-bold uppercase">
            {d.opponentName ?? t('challenger')}
          </span>
        </div>
      </div>
    </div>
  )
}

const RACKET = new Set(['badminton', 'pickleball', 'tennis', 'table_tennis'])

/** Fixed sides: the court split by the net, a player per place, empty places dashed. */
function Sides({
  d,
  court,
  colours,
  t,
}: {
  d: MatchCardData
  court: CourtKind | null
  colours: ReturnType<typeof sportColours>
  t: T
}) {
  const perSide = Math.max(1, Math.floor((d.capacity ?? 2) / 2))
  const inA = Math.min(d.slotsFilled, perSide)
  const inB = Math.min(Math.max(d.slotsFilled - perSide, 0), perSide)
  const glyph: Glyph = RACKET.has(d.sport) ? 'personRacket' : 'personStanding'
  if (!court) return <div className={cn(STAGE, colours.deep)} aria-hidden />
  const { l, w } = COURT_SIZE[court]
  const size = w * (perSide === 1 ? 0.5 : 0.4)
  const ys = perSide === 1 ? [w / 2] : [w * 0.27, w * 0.73]
  // The far side faces the net too: mirrored around its own centre line (an SVG transform; a
  // CSS flip on a nested <svg> moves it off the court).
  const side = (cx: number, filled: number, mirror: boolean) => (
    <g transform={mirror ? `translate(${2 * cx} 0) scale(-1 1)` : undefined}>
      {ys.map((cy, i) => (
        <GlyphShape
          key={i}
          name={glyph}
          x={cx - size / 2}
          y={cy - size / 2}
          size={size}
          outline={i >= filled}
          className={i >= filled ? 'text-family-foreground/80' : 'fill-family-foreground'}
        />
      ))}
    </g>
  )
  return (
    <div className={cn(STAGE, colours.deep)} aria-hidden>
      <span className="absolute inset-3">
        <Court kind={court} className={cn('h-full w-full', colours.court)}>
          {side(l / 4, inA, false)}
          {side((3 * l) / 4, inB, true)}
          <text
            x={l / 2}
            y={w / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={w * 0.17}
            className="fill-family-foreground font-heading italic"
          >
            {t('vs')}
          </text>
        </Court>
      </span>
    </div>
  )
}

/** A group without sides: people in a grid and a fill bar. */
function Ticket({
  d,
  court,
  colours,
  t,
}: {
  d: MatchCardData
  court: CourtKind | null
  colours: ReturnType<typeof sportColours>
  t: T
}) {
  const capacity = d.capacity ?? 0
  const filled = Math.min(d.slotsFilled, capacity)
  const glyph: Glyph = RACKET.has(d.sport) ? 'personRacket' : 'personStanding'
  const showPeople = capacity > 0 && capacity <= 16
  return (
    <div className={cn(STAGE, colours.deep)} aria-hidden>
      <Backdrop court={court} colour={colours.court} />
      <div className="relative flex h-full flex-col items-center justify-center gap-2 px-4">
        {showPeople && (
          <span
            className={cn('grid gap-x-1.5 gap-y-1', capacity <= 10 ? 'grid-cols-5' : 'grid-cols-8')}
          >
            {Array.from({ length: capacity }, (_, i) => (
              <GlyphIcon
                key={i}
                name={glyph}
                outline={i >= filled}
                className={cn('size-6', i >= filled && 'text-family-foreground/75')}
              />
            ))}
          </span>
        )}
        <span className="h-1.5 w-40 overflow-hidden rounded-full bg-family-foreground/20">
          <span
            className="block h-full rounded-full bg-action"
            style={{ width: `${capacity ? Math.round((filled / capacity) * 100) : 0}%` }}
          />
        </span>
        <span className="text-xs font-bold">
          {t('people', { filled, capacity })}
          {d.format === 'open_session' && ` · ${t('rotating')}`}
        </span>
      </div>
    </div>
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

/** A team short of players: its formation, the missing positions dashed in lime. */
function Lineup({
  d,
  court,
  colours,
  t,
}: {
  d: MatchCardData
  court: CourtKind | null
  colours: ReturnType<typeof sportColours>
  t: T
}) {
  const lines = court ? FORMATION[court] : undefined
  if (!court || !lines) return <div className={cn(STAGE, colours.deep)} aria-hidden />
  const { l, w } = COURT_SIZE[court]
  const r = w * 0.075
  const missing = new Map<FieldPosition, number>()
  for (const p of d.neededPositions) missing.set(p, (missing.get(p) ?? 0) + 1)
  return (
    <div className={cn(STAGE, colours.deep)} aria-hidden>
      <span className="absolute inset-3">
        <Court kind={court} className={cn('h-full w-full', colours.court)}>
          {FIELD_POSITIONS.map((pos, li) => {
            const n = lines[li]!
            const open = Math.min(missing.get(pos) ?? 0, n)
            return Array.from({ length: n }, (_, i) => {
              const cx = l * LINE_X[li]!
              const cy = (w * (i + 1)) / (n + 1)
              const isOpen = i >= n - open
              return isOpen ? (
                <g key={`${pos}-${i}`}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r * 1.6}
                    strokeWidth={2}
                    strokeDasharray="3 2"
                    vectorEffect="non-scaling-stroke"
                    className="fill-stadium/40 stroke-action"
                  />
                  <text
                    x={cx}
                    y={cy}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={r * 1.25}
                    className="fill-action font-sans font-bold"
                  >
                    {t(`positionShort.${pos}`)}
                  </text>
                </g>
              ) : (
                <circle
                  key={`${pos}-${i}`}
                  cx={cx}
                  cy={cy}
                  r={r * 0.75}
                  className="fill-family-foreground"
                />
              )
            })
          })}
        </Court>
      </span>
    </div>
  )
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
  const colours = sportColours(d.sport)
  const court = courtKindOf(d.sport, d.pitchType)
  const countdown = d.slotState === 'cancelled' ? null : kickoffCountdown(d.startsAt, now)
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
    where && d.slotState !== 'cancelled'
      ? `/venues?${new URLSearchParams({
          lat: String(where.lat),
          lng: String(where.lng),
          q: d.venue.name,
        }).toString()}`
      : null
  const person = d.format !== 'team_match'
  // A zero team share (the host pays the pitch) reads as no fee, not as 0 VND.
  const price = person ? d.pricePerPerson : d.teamShare || null

  const stageProps = { d, court, colours, t }
  return (
    <article
      aria-label={t('label', { title, when })}
      className={cn(
        'relative flex h-full flex-col overflow-hidden rounded-md border bg-card text-card-foreground',
        href &&
          'transition-[transform,border-color] duration-fast hover:border-action-ink motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
      )}
    >
      <div
        className={cn(
          'flex h-10 items-center justify-between gap-2 px-3 text-family-foreground',
          colours.strip,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-bold uppercase tracking-[0.06em]">
          <SportIcon sport={d.sport} className="size-4" />
          <span className="truncate">
            {sportLabel} · {kind}
          </span>
        </span>
        {countdown && (
          <TimeBadge
            countdown={countdown}
            label={tGames(`countdown.${countdown.key}`, { count: countdown.count })}
          />
        )}
      </div>

      {/* Cancelled: the stage loses its colour, not its contrast. */}
      <div className={cn(d.slotState === 'cancelled' && 'grayscale')}>
        {variant === 'scoreboard' && (
          <Scoreboard
            {...stageProps}
            time={time}
            date={`${weekday} ${dayMonth}`}
            reliability={reliability}
          />
        )}
        {variant === 'sides' && <Sides {...stageProps} />}
        {variant === 'ticket' && <Ticket {...stageProps} />}
        {variant === 'lineup' && <Lineup {...stageProps} />}
      </div>

      <div className="space-y-2 px-4 pt-3">
        <h3 className="truncate font-semibold leading-tight">{title}</h3>
        <p className="flex items-center gap-1.5 text-sm">
          <Icon name="event" className="text-muted-foreground" />
          <span className="tabular-nums">
            {when}–{formatTime(d.endsAt, locale)}
          </span>
        </p>
        <div className="flex gap-1.5 text-sm">
          <Icon name="location_on" className="mt-0.5 text-muted-foreground" />
          <div className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn('font-medium', !d.venue.name && 'text-muted-foreground')}>
                {d.venue.name || t('venueTbc')}
              </span>
              <VenueTrust status={d.venue.status} />
            </span>
            {d.venue.address && (
              <span className="block truncate text-xs text-muted-foreground">
                {d.venue.address}
              </span>
            )}
          </div>
        </div>
        {variant === 'lineup' && missing && (
          <p className="text-sm font-semibold">{t('missing', { list: missing })}</p>
        )}
        <ul className="flex flex-wrap items-center gap-1.5">
          <li>
            <LevelScale min={d.levelMin} max={d.levelMax} label={levelLabel} />
          </li>
          {badges.map((b) => (
            <li key={b.key} className="max-w-full">
              <Badge tone={b.tone} icon={b.icon}>
                {b.label}
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      <div
        className={cn(
          'relative mt-auto flex items-end justify-between gap-3 px-4 pb-3 pt-3',
          variant === 'ticket'
            ? "mt-3 border-t-2 border-dashed before:absolute before:-left-2 before:-top-2 before:size-4 before:rounded-full before:border before:bg-background before:content-[''] after:absolute after:-right-2 after:-top-2 after:size-4 after:rounded-full after:border after:bg-background after:content-['']"
            : 'mt-3 border-t',
        )}
      >
        <div className="min-w-0">
          <p className={labelClass}>{person ? t('price.person') : t('price.team')}</p>
          <p className="mt-1 font-heading text-2xl leading-none tabular-nums">
            {price !== null ? (
              formatVnd(price)
            ) : (
              <span className="font-sans text-sm font-semibold text-muted-foreground">
                {person ? t('price.personNone') : t('price.none')}
              </span>
            )}
          </p>
          {!person && (
            <p className="mt-1 text-xs text-muted-foreground">
              {d.depositAmount > 0
                ? t('deposit', { amount: formatVnd(d.depositAmount) })
                : t('noDeposit')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {d.fits && (
            <Badge tone="fit" icon="how_to_reg">
              {t('badges.fits')}
            </Badge>
          )}
          {href && (
            <Link
              href={href}
              aria-label={t('viewVenueLabel', { venue: d.venue.name, title, when })}
              className="inline-flex items-center gap-1 text-sm font-semibold text-action-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
            >
              {t('viewVenue')}
              <Icon name="arrow_forward" />
            </Link>
          )}
        </div>
      </div>
    </article>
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
    <ul className={cn('grid grid-cols-1 gap-4', className)}>
      {cards.map((d) => (
        <li key={d.id}>
          <MatchCard d={d} now={now} />
        </li>
      ))}
    </ul>
  )
}
