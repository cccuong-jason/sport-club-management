import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'

/**
 * The first line of a page of the card section (ADR 0078): its title, a white way back on the left and one
 * white action on the right. With `back` it is a page about one thing: on a phone it stands in for the
 * top bar and the five places (styles/card.css). `lead` is the one sentence under the title. It lies on the
 * ground or on the stage behind a card.
 */
export function PageBar({
  title,
  lead,
  back,
  action,
}: {
  title: ReactNode
  lead?: ReactNode
  back?: { href: string; label: string }
  /** One `.bar-button`. */
  action?: ReactNode
}) {
  return (
    <>
      <div className="page-bar" data-back={back ? '' : undefined}>
        {back && (
          <Link href={back.href} className="bar-button">
            <Icon name="back" />
            <span className="sr-only">{back.label}</span>
          </Link>
        )}
        <h1>{title}</h1>
        {action}
      </div>
      {lead && <p className="lead">{lead}</p>}
    </>
  )
}
