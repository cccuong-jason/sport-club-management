'use client'

import { useTranslations } from 'next-intl'
import { useEffect } from 'react'
import type { Located } from '@/components/location/LocationSheet'
import type { LatLng, PlacePick } from '@/lib/map-box'
import { clsx as cn } from 'clsx'
import { nearPick } from './locate'

/*
 * The map's status (ADR 0055): what is in view, "searching", "zoom in", or "search this area"
 * when the view left the loaded box; and the location messages. Both are about the map, so they
 * ride in their own small chunk beside it.
 *
 * What is in view is in the list's header already, so at rest it is only announced. "Search this area" and
 * the other states show on the map by the search field, in a strip the camera keeps clear.
 */

type StatusProps = {
  pending: boolean
  wide: boolean
  stale: boolean
  inView: number
  onSearchArea: () => void
}

export function MapStatusLine({ pending, wide, stale, inView, onSearchArea }: StatusProps) {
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
            'pointer-events-auto inline-flex min-h-11 items-center rounded-xl bg-surface px-4 text-[0.9375rem] shadow-float',
        )}
      >
        {searchArea ? t('inView', { count: inView }) : text}
      </span>
      {searchArea && (
        <button
          type="button"
          onClick={onSearchArea}
          className="btn btn-secondary pointer-events-auto min-h-11 shrink-0 px-4 text-[0.9375rem] shadow-float"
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
  onLocated,
}: {
  loc: 'idle' | 'locating' | 'denied' | 'unavailable'
  /** The player shared their position (then the privacy note shows). */
  located: boolean
  /** The location sheet (ADR 0062) got a position or an area: look there, as after "near me". */
  onLocated: (me: LatLng | null, pick: PlacePick) => void
}) {
  useEffect(() => {
    const look = (e: Event) => {
      const { at, mine } = (e as CustomEvent<Located>).detail
      onLocated(mine ? at : null, nearPick(at))
    }
    addEventListener('scm:located', look)
    return () => removeEventListener('scm:located', look)
  })
  const t = useTranslations('GamesMap')
  const message = loc === 'idle' ? null : t(`location.${loc}`)
  return (
    <p
      aria-live="polite"
      className={cn(
        'pointer-events-auto max-w-md rounded-xl bg-surface p-3 text-sm shadow-float',
        !message && 'sr-only',
      )}
    >
      {message}
      {loc === 'idle' && located && t('location.privacy')}
    </p>
  )
}
