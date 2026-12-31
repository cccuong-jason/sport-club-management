'use client'

import { useLocale, useTranslations } from 'next-intl'
import { distanceKm, formatKm, formatKmNumber, type Point } from '@/lib/distance'
import { intlLocale } from '@/lib/format'
import { useOrigin } from '@/lib/viewer-position'

/*
 * How far a pitch is from the player, or from the area they picked, on the device only. Without
 * either there is nothing; it never prompts here.
 */

/** "2,1 km"; without anywhere to measure from, nothing. */
export function Distance({
  lat,
  lng,
  separator = '',
  figure = false,
  long = false,
  sentence = false,
}: Point & {
  separator?: string
  /** On a game card: the number large, its unit under it. */
  figure?: boolean
  /** In a sentence: "2,1 km from you", not only the number. An area is always named. */
  long?: boolean
  /** The whole sentence of a venue's panel (`Lead.game.venue`). */
  sentence?: boolean
}) {
  const t = useTranslations('Match')
  const tLead = useTranslations('Lead.game')
  const locale = useLocale()
  const from = useOrigin()
  if (!from) return null
  const km = distanceKm(from.at, { lat, lng })
  const area = from.area
  if (figure)
    return (
      <span data-distance>
        <strong>{formatKmNumber(km, intlLocale(locale))}</strong>{' '}
        <small>{area ? t('card.awayFrom', { area }) : t('card.away')}</small>
      </span>
    )
  const text = formatKm(km, intlLocale(locale))
  if (sentence)
    return (
      <span data-distance>
        {area ? tLead('venueFrom', { distance: text, area }) : tLead('venue', { distance: text })}
      </span>
    )
  const words = area
    ? t('distanceFrom', { distance: text, area })
    : t('distance', { distance: text })
  return (
    <span data-distance>
      <span aria-hidden className="whitespace-pre">
        {separator}
        {long || area ? words : text}
      </span>
      <span className="sr-only">{words}</span>
    </span>
  )
}
