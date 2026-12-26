'use client'

import { useSyncExternalStore } from 'react'
import type { Area } from './areas'
import { roundedPosition, type Point } from './distance'

/*
 * Where distances are measured from, on the device only (ADR 0055, 0062). The player's position
 * is rounded before anything sees it, shared by everything on the page, never stored or logged, and
 * sent only when the player asks for the way to a pitch (to our own server, ADR 0067); reading it never prompts, and asking for it (`askPosition`) is always the player's own
 * press. Without it an area they picked by hand stands in: that one is kept, in this browser.
 */

export type Refusal = 'denied' | 'unavailable'

/** `area` names the place measured from; null when it is the player's own position. */
export type Origin = { at: Point; area: string | null; id?: string }

const AREA_KEY = 'scm-area'
/** Says only that the location was asked about once, never the answer or a place. */
export const ASKED_KEY = 'scm-location-asked'

let known: Origin | null = null
let picked: Origin | null = null
let started = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((tell) => tell())

/** Storage may be blocked (private mode): the choice then lasts as long as the page. */
const storage = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {
      // See above.
    }
  },
}

function storedArea(): Origin | null {
  try {
    const a = JSON.parse(storage.get(AREA_KEY) ?? 'null') as Partial<Area> | null
    return a && typeof a.name === 'string' && Number.isFinite(a.lat) && Number.isFinite(a.lng)
      ? {
          at: { lat: a.lat!, lng: a.lng! },
          area: a.name,
          id: a.id,
        }
      : null
  } catch {
    return null
  }
}

const current = () =>
  new Promise<Point | Refusal>((resolve) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const at = roundedPosition(coords.latitude, coords.longitude)
        known = { at, area: null }
        changed()
        resolve(at)
      },
      (err) => resolve(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { maximumAge: 600_000, timeout: 10_000 },
    ),
  )

/** What the browser says without asking the player; `unknown` in one that cannot tell. */
export async function positionPermission(): Promise<PermissionState | 'unknown' | 'none'> {
  if (!('geolocation' in navigator)) return 'none'
  if (!navigator.permissions) return 'unknown'
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state
  } catch {
    return 'unknown'
  }
}

/** Asks for the position; everything that shows a distance follows. */
export const askPosition = async (): Promise<Point | Refusal> =>
  'geolocation' in navigator ? current() : 'unavailable'

export function pickArea(a: Area) {
  storage.set(AREA_KEY, JSON.stringify(a))
  picked = { at: a, area: a.name, id: a.id }
  // What they say last counts, also after their position.
  known = null
  changed()
}

export const wasAsked = () => storage.get(ASKED_KEY) !== null
export const setAsked = () => storage.set(ASKED_KEY, '1')

function subscribe(tell: () => void) {
  listeners.add(tell)
  if (!started) {
    started = true
    picked = storedArea()
    if (picked) changed()
    void positionPermission().then((state) => {
      if (state === 'granted') void current()
    })
  }
  return () => void listeners.delete(tell)
}

const none = () => null

/** Where distances are measured from: the position, else the picked area, else null. */
export const useOrigin = (): Origin | null =>
  useSyncExternalStore(subscribe, () => known ?? picked, none)

/** The rounded position once the browser may share it, else null. */
export const useViewerPosition = (): Point | null =>
  useSyncExternalStore(subscribe, () => known?.at ?? null, none)
