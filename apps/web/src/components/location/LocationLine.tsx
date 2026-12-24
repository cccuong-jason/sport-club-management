'use client'

import { LocateFixed } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { lazy, Suspense, useEffect, useState } from 'react'
import { askPosition, positionPermission, useOrigin } from '@/lib/viewer-position'

const LocationSheet = lazy(() => import('./LocationSheet'))

/**
 * The quiet way to turn distances on, where they are missing, and what they are measured from
 * when the player picked an area (ADR 0062). With their position there is nothing to say, so it
 * waits until it knows; it stands under the games, where coming late moves nothing.
 */
export function LocationLine() {
  const t = useTranslations('Location')
  const from = useOrigin()
  const [open, setOpen] = useState(false)
  const [without, setWithout] = useState(false)
  useEffect(() => {
    // Allowed already: this asks nobody, it only learns whether the position came.
    void positionPermission()
      .then((state) => (state === 'granted' ? askPosition() : 'denied'))
      .then((r) => setWithout(typeof r === 'string'))
  }, [])
  if (!open && (from ? from.area === null : !without)) return null
  return (
    <div className="location-line" data-location-line>
      <LocateFixed aria-hidden />
      {from?.area && <span>{t('from', { area: from.area })}</span>}
      <button type="button" className="location-link" onClick={() => setOpen(true)}>
        {t(from?.area ? 'change' : 'turnOn')}
      </button>
      {open && (
        <Suspense>
          <LocationSheet onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  )
}
