'use client'

import { useEffect } from 'react'

/**
 * Moves the thumb of every `RubberTrack` on the page (ADR 0092), once for each layout. Its code comes after the
 * page, so no page's first load carries it; until then, or without it, a choice simply changes.
 */
export function RubberMotion() {
  useEffect(() => {
    const on = import('./watch').then((m) => m.watch()).catch(() => {})
    return () => void on.then((stop) => stop?.())
  }, [])
  return null
}
