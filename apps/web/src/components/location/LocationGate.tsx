'use client'

import { lazy, Suspense, useEffect, useState } from 'react'
import { positionPermission, wasAsked } from '@/lib/viewer-position'

const LocationSheet = lazy(() => import('./LocationSheet'))

/**
 * On the first signed-in visit, our own words about the location before the browser's (ADR
 * 0062). Not when the browser already has an answer, and never twice.
 */
export function LocationGate() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (wasAsked()) return
    let here = true
    void positionPermission().then((state) => {
      if (here && (state === 'prompt' || state === 'unknown')) setOpen(true)
    })
    return () => {
      here = false
    }
  }, [])
  return open ? (
    <Suspense>
      <LocationSheet onClose={() => setOpen(false)} />
    </Suspense>
  ) : null
}
