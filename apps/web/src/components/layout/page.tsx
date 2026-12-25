import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'
import { cn } from '@/lib/utils'

export { AsideLink } from './AsideLink'

/*
 * Page structure for the player shell (DESIGN.md section 5): no rules, no outlines, no rounded
 * corners. Groups are separated by space and sit on filled tiles (`bg-surface`); headings are
 * sentence case, big and tight. Server components only.
 */

/** The page title row: the title, a muted line, an optional aside on the right. */
export function PageHeader({
  title,
  subtitle,
  aside,
}: {
  title: ReactNode
  subtitle?: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {aside && <div className="flex items-center gap-2 text-sm">{aside}</div>}
    </div>
  )
}

/**
 * A section: a real h2 (so landmarks and the outline stay), an optional
 * link on the right. No rule above it: sections are spaced apart by their parent (`space-y-10`).
 */
export function Section({
  id,
  title,
  aside,
  children,
  className,
}: {
  id: string
  title: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0', className)}>
      <div className="mb-3 flex min-h-6 flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={id} className="section-title">
          {title}
        </h2>
        {aside && <div className="shrink-0 text-sm text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  )
}

/** Small label (stat labels, column heads). */
export const labelClass = 'caps text-[0.8125rem] leading-tight text-muted-foreground'

/** A filled tile: the way to group things (no border). */
export function Surface({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode
  className?: string
  as?: 'div' | 'ul' | 'ol'
}) {
  return <Tag className={cn('bg-surface', className)}>{children}</Tag>
}

/** A row of stats on filled tiles, spaced apart (no rules). */
export function StatGrid({
  children,
  className,
  label,
}: {
  children: ReactNode
  className?: string
  label?: string
}) {
  return (
    <dl aria-label={label} className={cn('grid grid-cols-2 gap-2 sm:grid-cols-4', className)}>
      {children}
    </dl>
  )
}

/** One stat: a small label over a big tabular number. */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 bg-surface px-3 py-3">
      <dt className={labelClass}>{label}</dt>
      <dd className="numerals text-3xl">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}

/** What to do next when there is nothing to show: one line, one action. */
export function EmptyState({
  title,
  body,
  action,
  picture,
}: {
  title: ReactNode
  body?: ReactNode
  action?: { href: string; label: string }
  /** One scene (<Art>): over the words on a phone, beside them on a wide screen. */
  picture?: ReactNode
}) {
  return (
    <div className="empty-state">
      {picture}
      <div>
        <p className="font-semibold">{title}</p>
        {body && <p className="max-w-prose text-sm text-muted-foreground">{body}</p>}
        {action && (
          <Link href={action.href} className="btn btn-primary mt-1">
            {action.label}
          </Link>
        )}
      </div>
    </div>
  )
}

/** A date block for list rows: a filled square, weekday over the day and month. */
export function DateBlock({ weekday, dayMonth }: { weekday: string; dayMonth: string }) {
  return (
    <div className="flex size-14 shrink-0 flex-col items-center justify-center bg-surface-raised text-center">
      <span className="caps whitespace-nowrap text-xs leading-none text-muted-foreground">
        {weekday}
      </span>
      <span className="numerals mt-1 text-lg">{dayMonth}</span>
    </div>
  )
}
