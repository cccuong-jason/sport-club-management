import { Lock, Globe } from 'lucide-react'
import type { ReactNode } from 'react'
import { BAND_CHIP, FAMILY_GRADIENT, monogram, type SportFamily } from '@/lib/sport'
import { cn } from '@/lib/utils'

/*
 * The one expressive object of the shell (ADR 0051): trading-card style player and team cards.
 * Gradient body by sport family (never by score), softer corners, lifted with a shadow.
 * Every number on them comes from the caller's data; a missing number is shown as a dash.
 */

const cardLabel = 'text-xs font-semibold uppercase tracking-[0.08em] text-family-foreground/80'

function CardShell({
  family,
  label,
  className,
  children,
}: {
  family: SportFamily
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <article
      aria-label={label}
      data-card-art
      className={cn(
        'relative isolate overflow-hidden rounded-card bg-gradient-to-br p-4 text-family-foreground shadow-card ring-1 ring-line/10',
        FAMILY_GRADIENT[family],
        className,
      )}
    >
      {/* Floodlight sheen and a pitch-line arc: decoration only. */}
      <span
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 -z-10 size-48 rounded-full bg-gradient-to-bl from-line/20 to-transparent"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-20 -left-10 -z-10 size-44 rounded-full border border-line/10"
      />
      {children}
    </article>
  )
}

export function LevelChip({ band, label }: { band: number | null; label: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-bold ring-1 ring-line/25',
        band ? BAND_CHIP[band] : 'bg-line/15 text-family-foreground',
      )}
    >
      {label}
    </span>
  )
}

function CardStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={cardLabel}>{label}</dt>
      <dd className="font-heading text-3xl leading-none tabular-nums">{value}</dd>
    </div>
  )
}

export type PlayerCardData = {
  name: string
  family: SportFamily
  /** Position labels, already translated. */
  positions: string[]
  levelBand: number | null
  levelLabel: string
  subtitle: string | null
  stats: { label: string; value: ReactNode }[]
  /** Public strengths, already translated. */
  strengths: string[]
  strengthsLabel: string
  visibility: { public: boolean; label: string }
}

/** The player's card. `size="compact"` for the Home column. */
export function PlayerTradingCard({
  data,
  label,
  size = 'full',
}: {
  data: PlayerCardData
  label: string
  size?: 'full' | 'compact'
}) {
  return (
    <CardShell family={data.family} label={label} className="w-full max-w-sm">
      <div className="flex items-start justify-between gap-3">
        <LevelChip band={data.levelBand} label={data.levelLabel} />
        <span className="text-right text-xs font-semibold uppercase tracking-[0.08em] text-family-foreground/80">
          {data.positions.join(' · ')}
        </span>
      </div>
      <div className={cn('flex items-end gap-3', size === 'full' ? 'mt-8' : 'mt-5')}>
        <span
          aria-hidden
          className="grid size-14 shrink-0 place-items-center rounded-full bg-line/15 font-heading text-2xl ring-1 ring-line/25"
        >
          {monogram(data.name)}
        </span>
        <div className="min-w-0">
          <p className="truncate font-heading text-3xl uppercase leading-[1.1]">{data.name}</p>
          {data.subtitle && (
            <p className="truncate text-sm text-family-foreground/80">{data.subtitle}</p>
          )}
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line/20 pt-3">
        {data.stats.map((s) => (
          <CardStat key={s.label} label={s.label} value={s.value} />
        ))}
      </dl>
      {size === 'full' && (
        <div className="mt-4 border-t border-line/20 pt-3">
          <p className={cardLabel}>{data.strengthsLabel}</p>
          {data.strengths.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {data.strengths.map((s) => (
                <li key={s} className="rounded-full bg-line/15 px-2.5 py-0.5 text-xs font-semibold">
                  {s}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-family-foreground/80">-</p>
          )}
        </div>
      )}
      <p className="mt-4 flex items-center gap-1.5 text-xs font-semibold text-family-foreground/80">
        {data.visibility.public ? (
          <Globe className="size-3.5" aria-hidden />
        ) : (
          <Lock className="size-3.5" aria-hidden />
        )}
        {data.visibility.label}
      </p>
    </CardShell>
  )
}

export type TeamCardData = {
  name: string
  family: SportFamily
  sportLabel: string
  roleLabel: string
  stats: { label: string; value: ReactNode }[]
  /** Shown top right, e.g. "Active team". */
  badge?: string
}

/**
 * A compact squad card for a team. `cover` is an optional full-card link or button (the
 * stretched-link pattern), so the card itself never sits inside an interactive element.
 */
export function TeamTradingCard({
  data,
  label,
  cover,
}: {
  data: TeamCardData
  label: string
  cover?: ReactNode
}) {
  return (
    <CardShell
      family={data.family}
      label={label}
      className="h-full transition-transform duration-fast focus-within:ring-2 focus-within:ring-ring hover:-translate-y-0.5"
    >
      <div className="flex items-start justify-between gap-2">
        <span className={cardLabel}>{data.sportLabel}</span>
        {data.badge && (
          <span className="rounded-full bg-action px-2 py-0.5 text-xs font-bold text-action-foreground">
            {data.badge}
          </span>
        )}
      </div>
      <div className="mt-5 flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-md bg-line/15 font-heading text-xl ring-1 ring-line/25"
        >
          {monogram(data.name)}
        </span>
        <div className="min-w-0">
          <p className="truncate font-heading text-2xl uppercase leading-[1.1]">{data.name}</p>
          <p className="truncate text-sm text-family-foreground/80">{data.roleLabel}</p>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line/20 pt-3">
        {data.stats.map((s) => (
          <CardStat key={s.label} label={s.label} value={s.value} />
        ))}
      </dl>
      {cover}
    </CardShell>
  )
}

/** The class for a TeamTradingCard `cover` link or button. */
export const cardCoverClass = 'absolute inset-0 z-10 rounded-card focus-visible:outline-none'
