'use client'

import { useTranslations } from 'next-intl'
import { clsx as cn } from 'clsx'

/*
 * The map's status line (ADR 0055): what is in view, "searching", "zoom in", or "search this
 * area" when the view left the loaded box; and the location messages. Both are about the map,
 * so they ride in their own small chunk beside it.
 */
export default function MapStatus({
  pending,
  wide,
  stale,
  inView,
  loc,
  located,
  onSearchArea,
}: {
  pending: boolean
  wide: boolean
  stale: boolean
  inView: number
  loc: 'idle' | 'locating' | 'denied' | 'unavailable'
  /** The player shared their position (then the privacy note shows). */
  located: boolean
  onSearchArea: () => void
}) {
  const t = useTranslations('GamesMap')
  const message = loc === 'idle' ? null : t(`location.${loc}`)
  return (
    <>
      <div className="flex justify-center">
        <div className="pointer-events-auto inline-flex min-h-9 items-center gap-2 bg-surface px-3 text-sm">
          {stale && !pending && !wide ? (
            <button
              type="button"
              onClick={onSearchArea}
              className="caps text-action-ink focus-visible:outline-none"
            >
              {t('searchArea')}
            </button>
          ) : (
            <span role="status">
              {pending
                ? t('searching')
                : wide
                  ? t('zoomInToSearch')
                  : t('inView', { count: inView })}
            </span>
          )}
        </div>
      </div>
      <p
        aria-live="polite"
        className={cn('pointer-events-auto max-w-md bg-surface p-2 text-xs', !message && 'sr-only')}
      >
        {message}
        {loc === 'idle' && located && t('location.privacy')}
      </p>
    </>
  )
}
