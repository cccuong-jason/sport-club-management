import type { OpenMatchPin } from '@scm/contract'

/*
 * Pure helpers of the map-first Games page (ADR 0055), isomorphic and unit tested: map boxes,
 * the rounding that keeps a player's position coarse, the date strip in Vietnam days, pin keys
 * for list items and the "closing soon" rule. Clustering is in lib/map-clusters.
 */

export type LatLng = { lat: number; lng: number }
export type MapBox = { minLat: number; minLng: number; maxLat: number; maxLng: number }

/** Where the map opens with no club home area and no position: central Ho Chi Minh City. */
export const HCMC_CENTRE: LatLng = { lat: 10.7769, lng: 106.7009 }

/**
 * Quick picks for the area picker (the fallback when location is refused or unavailable).
 * Centres are the city centres, not the provinces' bounding-box centres (since the July 2025
 * merger the provinces reach far beyond the cities). Names: `SeoPages.provinces.<id>`.
 */
export const MAP_CITIES = [
  { id: 'ho-chi-minh-city', centre: HCMC_CENTRE },
  { id: 'ha-noi', centre: { lat: 21.0285, lng: 105.8542 } },
  { id: 'da-nang', centre: { lat: 16.0544, lng: 108.2022 } },
  { id: 'hai-phong', centre: { lat: 20.8449, lng: 106.6881 } },
  { id: 'can-tho', centre: { lat: 10.0452, lng: 105.7469 } },
  { id: 'hue', centre: { lat: 16.4637, lng: 107.5909 } },
] as const

/** Zoom levels: a city, a district, a street. */
export const MAP_ZOOM = { city: 11, area: 13, place: 15, min: 5, max: 18 } as const

/**
 * A player's position goes into a query rounded to 3 decimals (about 110 m north-south), on
 * the client, and is never stored or logged (ADR 0055).
 */
export const roundCoord = (v: number, decimals = 3) => {
  const f = 10 ** decimals
  return Math.round(v * f) / f
}
export const roundPosition = (p: LatLng): LatLng => ({
  lat: roundCoord(p.lat),
  lng: roundCoord(p.lng),
})

export const boxCentre = (b: MapBox): LatLng => ({
  lat: (b.minLat + b.maxLat) / 2,
  lng: (b.minLng + b.maxLng) / 2,
})

export const inBox = (b: MapBox, p: LatLng) =>
  p.lat >= b.minLat && p.lat <= b.maxLat && p.lng >= b.minLng && p.lng <= b.maxLng

export const boxContains = (outer: MapBox, inner: MapBox) =>
  inner.minLat >= outer.minLat &&
  inner.maxLat <= outer.maxLat &&
  inner.minLng >= outer.minLng &&
  inner.maxLng <= outer.maxLng

/** A box around a point, `halfDeg` each way (longitude widened for the latitude). */
export function boxAround(p: LatLng, halfDeg: number): MapBox {
  const lngHalf = halfDeg / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180))
  return clean({
    minLat: p.lat - halfDeg,
    maxLat: p.lat + halfDeg,
    minLng: p.lng - lngHalf,
    maxLng: p.lng + lngHalf,
  })
}

/**
 * The box to fetch for a viewport: grown by `ratio` on each side so short pans need no new
 * request, then cut to `maxDeg` a side around its centre (the API's limit), rounded to 4
 * decimals so equal views give equal (cacheable) queries.
 */
export function fetchBox(view: MapBox, maxDeg: number, ratio = 0.25): MapBox {
  const dLat = (view.maxLat - view.minLat) * ratio
  const dLng = (view.maxLng - view.minLng) * ratio
  const grown = {
    minLat: view.minLat - dLat,
    maxLat: view.maxLat + dLat,
    minLng: view.minLng - dLng,
    maxLng: view.maxLng + dLng,
  }
  const c = boxCentre(grown)
  const halfLat = Math.min(maxDeg, grown.maxLat - grown.minLat) / 2
  const halfLng = Math.min(maxDeg, grown.maxLng - grown.minLng) / 2
  return clean({
    minLat: c.lat - halfLat,
    maxLat: c.lat + halfLat,
    minLng: c.lng - halfLng,
    maxLng: c.lng + halfLng,
  })
}

/** True when a viewport is wider or taller than the API serves (then: "zoom in"). */
export const tooWide = (view: MapBox, maxDeg: number) =>
  view.maxLat - view.minLat > maxDeg || view.maxLng - view.minLng > maxDeg

function clean(b: MapBox): MapBox {
  const r = (v: number) => Math.round(v * 1e4) / 1e4
  return {
    minLat: Math.max(-90, r(b.minLat)),
    maxLat: Math.min(90, r(b.maxLat)),
    minLng: Math.max(-180, r(b.minLng)),
    maxLng: Math.min(180, r(b.maxLng)),
  }
}

// ---------------------------------------------------------------------------
// Days (Vietnam time, UTC+7 all year)

const VN_OFFSET_MS = 7 * 3_600_000
const DAY_MS = 86_400_000

/** "2026-12-21": the Vietnam calendar date of an instant. */
export function vnDayKey(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

/** The date strip: today and the next `days - 1` days, as day keys. */
export function dateStrip(now: Date, days: number): string[] {
  const start = Date.parse(`${vnDayKey(now)}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  )
}

/** A day key from the URL, if it is one of the strip's days. */
export function parseDay(raw: string | null | undefined, now: Date, days: number): string | null {
  return raw && DAY_KEY.test(raw) && dateStrip(now, days).includes(raw) ? raw : null
}

/** Kick-off window of one Vietnam day, as offset ISO strings for the API. */
export function dayWindow(day: string): { from: string; to: string } {
  const start = Date.parse(`${day}T00:00:00+07:00`)
  const iso = (ms: number) => `${new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 19)}+07:00`
  return { from: iso(start), to: iso(start + DAY_MS) }
}

/** Noon of a day key, for formatting its weekday and date. */
export const dayDate = (day: string) => new Date(`${day}T12:00:00+07:00`)

// ---------------------------------------------------------------------------
// Pins

/**
 * The pin a list item belongs to, the same rule as core's: its directory venue, else its
 * position at 4 decimals. A free-text position on a rounding edge can differ from Postgres's
 * numeric rounding, so `pinFor` falls back to the nearest place pin.
 */
export function pinKeyOf(venue: {
  venueId: string | null
  location: LatLng | null
}): string | null {
  if (venue.venueId) return `v:${venue.venueId}`
  if (!venue.location) return null
  return `p:${venue.location.lat.toFixed(4)},${venue.location.lng.toFixed(4)}`
}

export function pinFor<P extends Pick<OpenMatchPin, 'key' | 'location'>>(
  pins: readonly P[],
  venue: { venueId: string | null; location: LatLng | null },
): P | null {
  const key = pinKeyOf(venue)
  if (!key) return null
  const exact = pins.find((p) => p.key === key)
  if (exact || venue.venueId || !venue.location) return exact ?? null
  let best: P | null = null
  let bestM = 25
  for (const p of pins) {
    if (!p.key.startsWith('p:')) continue
    const m = metres(p.location, venue.location)
    if (m < bestM) {
      best = p
      bestM = m
    }
  }
  return best
}

export function metres(a: LatLng, b: LatLng): number {
  const r = 6_371_000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(s))
}

/**
 * "Closing soon": a pin pulses while the last moment to take its next game (the accept
 * cut-off, before kick-off) is less than this far away. For team matches that cut-off is
 * 3 hours before kick-off (ADR 0024), so a team match pulses from 5 hours before kick-off.
 */
export const CLOSING_SOON_MS = 2 * 3_600_000

export function closingSoon(next: { acceptBy: string }, now: Date): boolean {
  const left = Date.parse(next.acceptBy) - now.getTime()
  return left > 0 && left <= CLOSING_SOON_MS
}
