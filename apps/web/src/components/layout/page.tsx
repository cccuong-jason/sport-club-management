import type { ReactNode } from 'react'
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
export const labelClass = 'info-label text-muted-foreground'
