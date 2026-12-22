import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'

/** A section's link on the right: condensed capitals with a chevron, a 44px target. */
export function AsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="caps -my-3 inline-flex min-h-11 shrink-0 items-center gap-1 text-sm tracking-[0.1em] text-foreground underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {children}
      <span aria-hidden>›</span>
    </Link>
  )
}
