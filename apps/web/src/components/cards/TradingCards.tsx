import { Lock, Globe } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Shield } from '@/components/match/parts'
import { Surface } from '@/components/match/Surface'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'

/*
 * Player and team cards (ADR 0051), in the same material as match cards: flat, one cut corner,
 * the sport's thin bar on top (never coloured by score). Every number on them comes from the
 * caller's data; a missing number is shown as a dash.
 */

const cardLabel = 'caps text-[0.8125rem] leading-tight text-muted-foreground'

function CardShell({
  sport,
  label,
  className,
  children,
}: {
  sport: string
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <article
      aria-label={label}
      data-card-art
      style={sportBar(sport) as CSSProperties}
      className={cn('cut-card mc-card p-4', className)}
    >
      <Surface sport={sport} />
      {children}
    </article>
  )
}

export function LevelChip({ band, label }: { band: number | null; label: string }) {
  return (
    <span
      className={cn(
        'caps inline-flex h-6 items-center px-2 text-[0.8125rem] leading-none',
        band ? 'bg-action text-action-foreground' : 'bg-surface-strong text-foreground',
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
      <dd className="numerals text-3xl">{value}</dd>
    </div>
  )
}

export type PlayerCardData = {
  name: string
  sport: string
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
    <CardShell sport={data.sport} label={label} className="w-full max-w-sm">
      <div className="flex items-start justify-between gap-3">
        <LevelChip band={data.levelBand} label={data.levelLabel} />
        <span className="caps text-right text-[0.8125rem] text-muted-foreground">
          {data.positions.join(' · ')}
        </span>
      </div>
      <div className={cn('flex items-end gap-3', size === 'full' ? 'mt-8' : 'mt-5')}>
        <Shield name={data.name} className="w-12 text-xl" />
        <div className="min-w-0">
          <p className="truncate font-heading text-3xl uppercase leading-[1.1]">{data.name}</p>
          {data.subtitle && (
            <p className="truncate text-sm text-muted-foreground">{data.subtitle}</p>
          )}
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3 pt-1">
        {data.stats.map((s) => (
          <CardStat key={s.label} label={s.label} value={s.value} />
        ))}
      </dl>
      {size === 'full' && (
        <div className="mt-4 pt-1">
          <p className={cardLabel}>{data.strengthsLabel}</p>
          {data.strengths.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {data.strengths.map((s) => (
                <li
                  key={s}
                  className="caps bg-surface-strong px-2 py-1 text-[0.8125rem] leading-none"
                >
                  {s}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">-</p>
          )}
        </div>
      )}
      <p className="mt-4 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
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
  sport: string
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
      sport={data.sport}
      label={label}
      className="h-full focus-within:bg-surface-raised hover:bg-surface-raised"
    >
      <div className="flex items-start justify-between gap-2">
        <span className={cardLabel}>{data.sportLabel}</span>
        {data.badge && (
          <span className="caps plate-ok px-2 py-1 text-[0.8125rem] leading-none text-success">
            {data.badge}
          </span>
        )}
      </div>
      <div className="mt-5 flex items-center gap-3">
        <Shield name={data.name} className="w-11 text-lg" />
        <div className="min-w-0">
          <p className="truncate font-heading text-2xl uppercase leading-[1.1]">{data.name}</p>
          <p className="truncate text-sm text-muted-foreground">{data.roleLabel}</p>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 pt-1">
        {data.stats.map((s) => (
          <CardStat key={s.label} label={s.label} value={s.value} />
        ))}
      </dl>
      {cover}
    </CardShell>
  )
}

/** The class for a TeamTradingCard `cover` link or button. */
export const cardCoverClass =
  'absolute inset-0 z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring'
