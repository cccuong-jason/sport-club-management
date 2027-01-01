'use client'

import { useEffect } from 'react'

/** Starts public/sw.js, which shows the offline page (ADR 0083). Without it everything else works the same. */
export function ServiceWorker() {
  useEffect(() => {
    navigator.serviceWorker?.register('/sw.js').catch(() => {})
  }, [])
  return null
}
