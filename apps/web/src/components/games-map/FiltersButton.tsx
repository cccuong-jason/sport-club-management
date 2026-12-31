import { Icon } from '@/components/icons/Icon'

/** The filters' sheet (MapFilters). */
export const FILTERS_ID = 'games-filters'

/** Opens the filters. The browser does it itself, so it works before any script has loaded. */
export function FiltersButton({ label, on }: { label: string; on: boolean }) {
  return (
    <button
      type="button"
      popoverTarget={FILTERS_ID}
      aria-haspopup="dialog"
      aria-label={label}
      data-on={on || undefined}
      className="filters-button"
    >
      <Icon name="settings" className="size-5" />
    </button>
  )
}
