'use client'

import { useEffect, useState } from 'react'
import { roundedPosition, type Point } from './distance'

/*
 * The player's position, on the device only (ADR 0055): rounded before anything sees it, shared
 * by everything on the page, never sent, stored or logged. Reading it never prompts; asking for
 * it (`askPosition`) is always the player's own press.
 */

export type Refusal = 'denied' | 'unavailable'

let known: Point | null = null
let read: Promise<void> | null = null
const listeners = new Set<(p: Point) => void>()

const current = () =>
  new Promise<Point | Refusal>((resolve) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        known = roundedPosition(coords.latitude, coords.longitude)
        for (const tell of listeners) tell(known)
        resolve(known)
      },
      (err) => resolve(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { maximumAge: 600_000, timeout: 10_000 },
    ),
  )

async function readIfAllowed() {
  if (!('geolocation' in navigator) || !navigator.permissions) return
  try {
    const { state } = await navigator.permissions.query({ name: 'geolocation' })
    if (state === 'granted') await current()
  } catch {
    // A browser that cannot answer counts as "not allowed".
  }
}

/** Asks for the position; everything that shows a distance follows. */
export const askPosition = async (): Promise<Point | Refusal> =>
  'geolocation' in navigator ? current() : 'unavailable'

/** The rounded position once the browser may share it, else null. */
export function useViewerPosition(): Point | null {
  const [at, setAt] = useState<Point | null>(null)
  useEffect(() => {
    listeners.add(setAt)
    if (known) setAt(known)
    else read ??= readIfAllowed()
    return () => void listeners.delete(setAt)
  }, [])
  return at
}
