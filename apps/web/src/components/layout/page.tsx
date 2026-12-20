import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'
import { cn } from '@/lib/utils'

/*
 * Page structure for the player shell (DESIGN.md section 5): structure from thin rules, not
 * boxes. Server components only.
 */

/** The page title row: 24px bold title, a muted line, an optional aside on the right. */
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
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {aside && <div className="flex items-center gap-2 text-sm">{aside}</div>}
    </div>
  )
}

/** A section opened by a 1px hairline: 20px bold heading, aside on the right. */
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
    <section aria-labelledby={id} className={cn('min-w-0 border-t pt-3', className)}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id={id} className="text-xl font-bold leading-tight">
          {title}
        </h2>
        {aside && <div className="shrink-0 text-sm text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  )
}

/** A link in a section aside. */
export function AsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="font-semibold text-action-ink underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </Link>
  )
}

/** Small uppercase tracked label (stat labels, column heads). */
export const labelClass = 'text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground'

/** A row of stats divided by hairlines; wraps without losing its rules. */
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
    <dl
      aria-label={label}
      className={cn(
        'grid grid-cols-2 gap-px overflow-hidden border bg-border sm:grid-cols-4',
        className,
      )}
    >
      {children}
    </dl>
  )
}

/** One stat: a small uppercase label over a big tabular number. */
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
    <div className="flex min-w-0 flex-col gap-1.5 bg-background px-3 py-3">
      <dt className={labelClass}>{label}</dt>
      <dd className="font-heading text-3xl leading-none tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}

/** What to do next when there is nothing to show: one line, one action. */
export function EmptyState({
  title,
  body,
  action,
  icon,
}: {
  title: ReactNode
  body?: ReactNode
  action?: { href: string; label: string }
  icon?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-2 border border-dashed px-4 py-5">
      {icon && <div className="text-muted-foreground">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {body && <p className="max-w-prose text-sm text-muted-foreground">{body}</p>}
      {action && (
        <Link
          href={action.href}
          className="mt-1 inline-flex h-9 items-center rounded-md bg-action px-3 text-sm font-semibold text-action-foreground hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {action.label}
        </Link>
      )}
    </div>
  )
}

/** A date block for list rows: weekday over a big day/month. */
export function DateBlock({ weekday, dayMonth }: { weekday: string; dayMonth: string }) {
  return (
    <div className="flex w-16 shrink-0 flex-col items-center border-r pr-3 text-center">
      <span className="whitespace-nowrap text-xs font-semibold uppercase text-muted-foreground">
        {weekday}
      </span>
      <span className="font-heading text-xl leading-tight tabular-nums">{dayMonth}</span>
    </div>
  )
}
