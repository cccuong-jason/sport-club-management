'use client'

import type { ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { distanceKm, formatKm, formatKmNumber, type Point } from '@/lib/distance'
import { intlLocale } from '@/lib/format'
import { useViewerPosition } from '@/lib/viewer-position'

/*
 * How far a pitch is from the player, on the device only. It shows only when the browser may
 * already share the location; it never prompts here.
 */

/** "2,1 km"; without a position the `fallback` (the district), or nothing. */
export function Distance({
  lat,
  lng,
  separator = '',
  figure = false,
  long = false,
  fallback = null,
}: Point & {
  separator?: string
  /** On a game card: the number large, its unit under it. */
  figure?: boolean
  /** In a sentence: "2,1 km from you", not only the number. */
  long?: boolean
  fallback?: ReactNode
}) {
  const t = useTranslations('Match')
  const locale = useLocale()
  const me = useViewerPosition()
  if (!me) return fallback
  const km = distanceKm(me, { lat, lng })
  if (figure)
    return (
      <span data-distance>
        <strong>{formatKmNumber(km, intlLocale(locale))}</strong> <small>{t('card.away')}</small>
      </span>
    )
  const text = formatKm(km, intlLocale(locale))
  return (
    <span data-distance>
      <span aria-hidden className="whitespace-pre">
        {separator}
        {long ? t('distance', { distance: text }) : text}
      </span>
      <span className="sr-only">{t('distance', { distance: text })}</span>
    </span>
  )
}
