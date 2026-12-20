import type { OpenMatchItem, VenueStatus } from '@scm/contract'
import { ArrowRight, BadgeCheck, Check, MapPin, ShieldCheck, TriangleAlert } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { labelClass } from '@/components/layout/page'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, formatVnd, formatWeekday, percent } from '@/lib/format'
import { isSoon, kickoffCountdown, type Countdown } from '@/lib/kickoff'
import {
  BAND_BG,
  FAMILY_DEEP,
  FAMILY_SOLID,
  MATCH_POST_SPORT,
  familyOf,
  monogram,
} from '@/lib/sport'
import { cn } from '@/lib/utils'

const BANDS = [1, 2, 3, 4, 5] as const

/** The countdown pill; lit in the action colour when the game is close. */
export async function CountdownPill({
  countdown,
  onBand = false,
}: {
  countdown: Countdown
  onBand?: boolean
}) {
  const t = await getTranslations('Games.countdown')
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-bold uppercase tracking-[0.06em]',
        isSoon(countdown)
          ? 'bg-action text-action-foreground'
          : onBand
            ? 'bg-family-foreground/15 text-family-foreground'
            : 'bg-muted text-foreground',
      )}
    >
      {t(countdown.key, { count: countdown.count })}
    </span>
  )
}

/** Five segments, the post's bands filled in their band colour. */
function LevelScale({ min, max, label }: { min: number; max: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="flex gap-0.5" aria-hidden>
        {BANDS.map((b) => (
          <span
            key={b}
            className={cn(
              'h-2 w-4 rounded-full',
              b >= min && b <= max ? BAND_BG[b] : 'bg-muted-foreground/25',
            )}
          />
        ))}
      </span>
      <span className="text-sm font-medium tabular-nums">{label}</span>
    </span>
  )
}

/** Venue trust from core: a badge for the statuses worth telling a player about. */
async function TrustBadge({ status }: { status: VenueStatus | undefined }) {
  if (!status || status === 'unverified') return null
  const t = await getTranslations('Venues.status')
  // Amber fails AA as text on light surfaces: it marks the icon only.
  const [Icon, tone, iconTone] =
    status === 'possibly_closed'
      ? [TriangleAlert, 'text-foreground', 'text-warning']
      : status === 'multi_source'
        ? [ShieldCheck, 'text-muted-foreground', '']
        : [BadgeCheck, 'text-success', '']
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', tone)}>
      <Icon className={cn('size-3.5 shrink-0', iconTone)} aria-hidden />
      {t(status)}
    </span>
  )
}

/**
 * An open game as a fixture: date band, the posting team against an open slot, venue with its
 * trust, level scale and the price per team. The whole card opens the venue on the Venues page
 * when its position is known; there is no web flow to take a game yet (ADR 0051, data gap 3).
 */
export async function FixtureCard({
  item,
  venueStatus,
  now,
}: {
  item: OpenMatchItem
  venueStatus: VenueStatus | undefined
  now: Date
}) {
  const [t, locale] = await Promise.all([getTranslations('Games'), getLocale()])
  const { post, host, levelFit } = item
  const family = familyOf(MATCH_POST_SPORT)
  const startsAt = new Date(post.startsAt)
  const countdown = kickoffCountdown(startsAt, now)
  const dayMonth = formatDayMonth(startsAt, locale)
  const time = formatTime(startsAt, locale)
  const share = post.feeShares?.guest ?? null
  const noShow = percent(host.reliability.noShowRate)
  const anyLevel = post.levelMin === 1 && post.levelMax === 5
  const levelLabel = anyLevel
    ? t('card.anyLevel')
    : post.levelMin === post.levelMax
      ? t('level', { band: post.levelMin })
      : t('levelRange', { min: post.levelMin, max: post.levelMax })
  const venueName = post.venue.name.trim()
  const where = post.venue.location
  const href = where
    ? `/venues?${new URLSearchParams({
        lat: String(where.lat),
        lng: String(where.lng),
        q: venueName,
      }).toString()}`
    : null
  const hostLine = host.reliability.lowSample
    ? t('newTeam')
    : [
        t('hostMatches', { count: host.reliability.matches }),
        noShow !== null ? t('noShowRate', { percent: noShow }) : null,
      ]
        .filter(Boolean)
        .join(' · ')

  const when = `${formatWeekday(startsAt, locale)} ${dayMonth} ${time}`
  return (
    <article
      aria-label={t('card.label', { host: post.hostClubName, when })}
      className={cn(
        'relative flex h-full flex-col overflow-hidden rounded-lg border bg-card text-card-foreground',
        href &&
          'transition-[transform,border-color] duration-fast hover:border-action-ink motion-safe:hover:-translate-y-0.5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
      )}
    >
      {/* Date band, sport-tinted, with pitch markings drawn in the band's own ink. */}
      <div
        className={cn(
          'relative isolate flex items-start justify-between gap-3 overflow-hidden px-4 pb-3 pt-3 text-family-foreground',
          FAMILY_DEEP[family],
        )}
      >
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <span className="absolute inset-y-0 right-24 w-px bg-family-foreground/10" />
          <span className="absolute right-24 top-1/2 size-24 -translate-y-1/2 translate-x-1/2 rounded-full border border-family-foreground/10" />
          <span className="absolute inset-y-3 right-0 w-10 border-y border-l border-family-foreground/10" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-family-foreground/80">
            {formatWeekday(startsAt, locale)}
          </p>
          <p className="mt-1 flex items-baseline gap-3 font-heading leading-none tabular-nums">
            <span className="text-4xl">{dayMonth}</span>
            <span className="h-6 w-px self-center bg-family-foreground/30" aria-hidden />
            <span className="text-2xl">{time}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {countdown && <CountdownPill countdown={countdown} onBand />}
          <span
            className={cn(
              'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset ring-family-foreground/30',
              FAMILY_SOLID[family],
            )}
          >
            {t(`pitchTypes.${post.pitchType}`)}
          </span>
        </div>
      </div>

      {/* The fixture: posting team against an open slot. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className={cn(
              'grid size-11 shrink-0 place-items-center rounded-md font-heading text-lg text-family-foreground',
              FAMILY_SOLID[family],
            )}
          >
            {monogram(post.hostClubName)}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-semibold leading-tight">{post.hostClubName}</span>
            <span className="block truncate text-xs text-muted-foreground">{hostLine}</span>
          </span>
        </div>
        <span className="font-heading text-lg text-muted-foreground" aria-hidden>
          {t('card.vs')}
        </span>
        <div className="flex min-w-0 items-center justify-end gap-3 text-right">
          <span className="sr-only min-w-0 sm:not-sr-only">
            <span className="block truncate font-semibold leading-tight">
              {t('card.challenger')}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {t('card.challengerHint')}
            </span>
          </span>
          <span
            aria-hidden
            className="grid size-11 shrink-0 place-items-center rounded-md border-2 border-dashed border-muted-foreground/50 font-heading text-xl text-muted-foreground"
          >
            ?
          </span>
        </div>
      </div>

      {/* Where and who it suits. */}
      <div className="space-y-3 border-t px-4 py-3 text-sm">
        <div className="flex gap-2">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className={cn('font-medium', !venueName && 'text-muted-foreground')}>
                {venueName || t('venueTbc')}
              </span>
              <TrustBadge status={venueStatus} />
            </span>
            {post.venue.address && (
              <span className="block truncate text-xs text-muted-foreground">
                {post.venue.address}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <LevelScale min={post.levelMin} max={post.levelMax} label={levelLabel} />
          {levelFit?.declaredBands && (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-success px-2 text-xs font-bold text-success-foreground">
              <Check className="size-3.5" aria-hidden />
              {t('fits')}
            </span>
          )}
        </div>
      </div>

      {/* Price per team, and the one thing a player can do here today. */}
      <div className="mt-auto flex items-end justify-between gap-3 border-t px-4 py-3">
        <div className="min-w-0">
          <p className={labelClass}>{t('card.fee')}</p>
          <p className="mt-1 font-heading text-3xl leading-none tabular-nums">
            {share === null ? (
              <span className="font-sans text-base font-semibold text-muted-foreground">
                {t('noFee')}
              </span>
            ) : (
              formatVnd(share)
            )}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {post.depositAmount > 0
              ? t('deposit', { amount: formatVnd(post.depositAmount) })
              : t('card.noDeposit')}
          </p>
        </div>
        {href && (
          <Link
            href={href}
            aria-label={t('card.viewVenueLabel', {
              venue: venueName,
              host: post.hostClubName,
              when,
            })}
            className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-action-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
          >
            {t('card.viewVenue')}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
    </article>
  )
}

/** Open games as fixture cards; the caller picks the columns for its panel width. */
export function FixtureGrid({
  items,
  venues,
  now,
  className,
}: {
  items: OpenMatchItem[]
  venues: Record<string, VenueStatus>
  now: Date
  className?: string
}) {
  return (
    <ul className={cn('grid grid-cols-1 gap-4', className)}>
      {items.map((item) => (
        <li key={item.post.id}>
          <FixtureCard
            item={item}
            venueStatus={item.post.venue.venueId ? venues[item.post.venue.venueId] : undefined}
            now={now}
          />
        </li>
      ))}
    </ul>
  )
}
