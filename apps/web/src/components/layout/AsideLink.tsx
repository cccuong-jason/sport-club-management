import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'

/** A section's link on the right: underlined, a 44px target. */
export function AsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="-my-3 inline-flex min-h-11 shrink-0 items-center whitespace-nowrap font-medium text-foreground underline underline-offset-[5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {children}
    </Link>
  )
}
