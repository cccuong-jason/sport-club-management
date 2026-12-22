'use client'

import { useTranslations } from 'next-intl'
import { clsx as cn } from 'clsx'

/*
 * The map's status (ADR 0055): what is in view, "searching", "zoom in", or "search this area"
 * when the view left the loaded box; and the location messages. Both are about the map, so they
 * ride in their own small chunk beside it.
 *
 * The status never covers a pin: what is in view is in the list header already, so at rest it is
 * only announced. "Search this area" and the other states show in the side list's header on a
 * desktop (`inline`), and on a phone in the strip under the search field and the chips, which
 * the map's camera keeps clear (`pill`).
 */

type StatusProps = {
  pending: boolean
  wide: boolean
  stale: boolean
  inView: number
  onSearchArea: () => void
  variant: 'inline' | 'pill'
}

export function MapStatusLine({
  pending,
  wide,
  stale,
  inView,
  onSearchArea,
  variant,
}: StatusProps) {
  const t = useTranslations('GamesMap')
  const searchArea = stale && !pending && !wide
  const text = pending
    ? t('searching')
    : wide
      ? t('zoomInToSearch')
      : t('inView', { count: inView })
  const atRest = !pending && !wide && !searchArea
  return (
    <>
      <span
        role="status"
        className={cn(
          (atRest || searchArea) && 'sr-only',
          !atRest &&
            !searchArea &&
            (variant === 'pill'
              ? 'pointer-events-auto inline-flex min-h-9 items-center bg-surface px-3 text-sm'
              : 'caps shrink-0 text-sm text-muted-foreground'),
        )}
      >
        {searchArea ? t('inView', { count: inView }) : text}
      </span>
      {searchArea && (
        <button
          type="button"
          onClick={onSearchArea}
          className={cn(
            'caps shrink-0',
            variant === 'pill'
              ? 'pointer-events-auto inline-flex min-h-11 items-center bg-surface px-3 text-sm text-action-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
              : 'btn btn-secondary px-3 text-sm',
          )}
        >
          {t('searchArea')}
        </button>
      )}
    </>
  )
}

/** Location messages: asking, denied, unavailable, and the privacy note once shared. */
export default function MapLocationNote({
  loc,
  located,
}: {
  loc: 'idle' | 'locating' | 'denied' | 'unavailable'
  /** The player shared their position (then the privacy note shows). */
  located: boolean
}) {
  const t = useTranslations('GamesMap')
  const message = loc === 'idle' ? null : t(`location.${loc}`)
  return (
    <p
      aria-live="polite"
      className={cn('pointer-events-auto max-w-md bg-surface p-2 text-xs', !message && 'sr-only')}
    >
      {message}
      {loc === 'idle' && located && t('location.privacy')}
    </p>
  )
}
