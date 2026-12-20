import type { ReactNode } from 'react'
import { Link } from '@/i18n/routing'
import { openClubAction } from '@/app/[locale]/(main)/settings/actions'

/**
 * A link to a page of one of the player's clubs. Club pages read the active club, so a link
 * into another club switches it first (a server action: no client JS). Children must be
 * phrasing content (spans), since the switch renders a button.
 */
export function ClubLink({
  clubId,
  activeClubId,
  href,
  className,
  children,
}: {
  clubId: string
  activeClubId: string | null
  href: string
  className?: string
  children: ReactNode
}) {
  if (clubId === activeClubId) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    )
  }
  return (
    <form action={openClubAction.bind(null, clubId, href)} className="contents">
      <button type="submit" className={className}>
        {children}
      </button>
    </form>
  )
}
