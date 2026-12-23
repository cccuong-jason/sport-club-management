'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { intlLocale } from '@/lib/format'
import { distanceKm, formatKm, roundedPosition, type Point } from '@/lib/distance'

/*
 * How far a pitch is from the player, on the device only. It shows only when the browser has
 * already been given the location (the venues page asks); it never prompts here. The position is
 * rounded, shared by every card on the page, and never sent, stored or logged.
 */

let position: Promise<Point | null> | null = null

function viewerPosition(): Promise<Point | null> {
  position ??= (async () => {
    if (!('geolocation' in navigator) || !navigator.permissions) return null
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' })
      if (status.state !== 'granted') return null
    } catch {
      return null
    }
    return new Promise<Point | null>((resolve) =>
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(roundedPosition(p.coords.latitude, p.coords.longitude)),
        () => resolve(null),
        { maximumAge: 600_000, timeout: 10_000 },
      ),
    )
  })()
  return position
}

/** "2,1 km" from the player to a pitch; null while either position is not known. */
export function useDistance(at: Point | null): string | null {
  const lat = at?.lat
  const lng = at?.lng
  const locale = useLocale()
  const [km, setKm] = useState<number | null>(null)
  useEffect(() => {
    if (lat === undefined || lng === undefined) return
    let live = true
    void viewerPosition().then((p) => {
      if (live && p) setKm(distanceKm(p, { lat, lng }))
    })
    return () => {
      live = false
    }
  }, [lat, lng])
  return km === null ? null : formatKm(km, intlLocale(locale))
}

/** "2,1 km"; without a position the `fallback` (the district), or nothing. */
export function Distance({
  lat,
  lng,
  separator,
  fallback = null,
}: Point & { separator: string; fallback?: string | null }) {
  const t = useTranslations('Match')
  const text = useDistance({ lat, lng })
  if (text === null)
    return fallback ? (
      <span className="shrink-0 whitespace-pre">
        {separator}
        {fallback}
      </span>
    ) : null
  return (
    <span className="shrink-0 whitespace-pre" data-distance>
      <span aria-hidden>
        {separator}
        {text}
      </span>
      <span className="sr-only">{t('distance', { distance: text })}</span>
    </span>
  )
}
