import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Link } from '@/i18n/routing'

/* Small server-side pieces shared by the portal pages. */

export function PageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="space-y-1">
      <h1 className="font-display text-2xl tracking-wide md:text-3xl">{title}</h1>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  )
}

const TONE: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  running: 'default',
  claimed: 'default',
  started: 'default',
  succeeded: 'secondary',
  done: 'secondary',
  failed: 'destructive',
  stopped: 'outline',
  cancelled: 'outline',
  pending: 'outline',
  queued: 'outline',
}

export function StatusBadge({ status, label }: { status: string; label: string }) {
  return <Badge variant={TONE[status] ?? 'outline'}>{label}</Badge>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>
}

/** Keyset pagination: only "next" (cursors are opaque). */
export function NextPage({ href, label }: { href: string | null; label: string }) {
  if (!href) return null
  return (
    <div className="flex justify-end">
      <Link href={href} className="text-sm font-medium underline underline-offset-4">
        {label}
      </Link>
    </div>
  )
}

/** Query string from defined values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

/**
 * A table that scrolls sideways on phones. The scroll container is focusable so keyboard users
 * can scroll it (WCAG 2.1.1; axe scrollable-region-focusable).
 */
export function OpsTable({ children }: { children: ReactNode }) {
  return (
    <div
      tabIndex={0}
      className="relative w-full overflow-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <table className="w-full caption-bottom text-sm">{children}</table>
    </div>
  )
}
