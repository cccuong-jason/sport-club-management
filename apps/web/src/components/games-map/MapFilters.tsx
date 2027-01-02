import { Icon } from '@/components/icons/Icon'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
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
          <RubberTrack as="ul" data-options={g.nav} className="rubber-bar">
            {g.options.map((o) => (
              <li key={o.id}>
                <a
                  href={o.href}
                  data-nav={g.nav}
                  className={RUBBER_SLOT}
                  aria-current={o.on ? 'true' : undefined}
                >
                  {o.label}
                </a>
              </li>
            ))}
          </RubberTrack>
        </nav>
      ))}
    </div>
  )
}
