import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { FILTERS_ID } from './FiltersButton'

/*
 * The filters of Find a game (ADR 0055), server-rendered links: they work without JavaScript, and the map
 * island turns a click on an `a[data-nav]` into a soft navigation that changes that one filter and keeps
 * the current map view. The sports are the dock (SportDock), the next days the strip over the list.
 */

/** Every filter the page has no room for, in a sheet the browser opens and closes itself. */
export function FiltersSheet({
  title,
  close,
  groups,
}: {
  title: string
  close: string
  groups: {
    label: string
    nav: 'day' | 'for' | 'level'
    options: { id: string; href: string; label: string; on: boolean }[]
  }[]
}) {
  return (
    <div id={FILTERS_ID} popover="auto" role="dialog" aria-label={title} className="filters">
      <div className="filters-top">
        <h2 className="deck-title">{title}</h2>
        <button
          type="button"
          popoverTarget={FILTERS_ID}
          popoverTargetAction="hide"
          aria-label={close}
          className="filters-button"
        >
          <Icon name="close" className="size-5" />
        </button>
      </div>
      {groups.map((g) => (
        <nav key={g.nav} aria-label={g.label}>
          <h3>{g.label}</h3>
          <ul data-options={g.nav}>
            {g.options.map((o) => (
              <li key={o.id}>
                <a href={o.href} data-nav={g.nav} aria-current={o.on ? 'true' : undefined}>
                  {o.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </div>
  )
}

/**
 * No game in view: zoom out (a link to a wider box; the map island zooms instead), drop the
 * day or the sport, or create a game.
 */
export function EmptyArea({
  figure,
  title,
  body,
  zoomOut,
  allDays,
  allSports,
  create,
}: {
  /** A drawing over the words. */
  figure: ReactNode
  /** Only what the list's heading does not say: which day is empty. */
  title: string | null
  body: string
  zoomOut: { href: string; label: string }
  allDays: { href: string; label: string } | null
  allSports: { href: string; label: string } | null
  create: { href: string; label: string }
}) {
  const secondary = 'btn btn-secondary'
  return (
    <div className="map-empty">
      {figure}
      {title && <p className="deck-title whitespace-normal">{title}</p>}
      <p className="lead">{body}</p>
      <div>
        <Link href={create.href} className="btn btn-primary">
          {create.label}
        </Link>
        <a href={zoomOut.href} data-map-zoom-out className={secondary}>
          {zoomOut.label}
        </a>
        {allDays && (
          <a href={allDays.href} data-nav="day" className={secondary}>
            {allDays.label}
          </a>
        )}
        {allSports && (
          <a href={allSports.href} data-nav="sport" className={secondary}>
            {allSports.label}
          </a>
        )}
      </div>
    </div>
  )
}
