/*
 * Distance from the player to a pitch, worked out on the device only (card v3): the browser's
 * position is rounded first and never leaves the page (not sent, stored or logged).
 */

export type Point = { lat: number; lng: number }

/** Three decimals: about 110 m, enough for "2,1 km" and no more precise than that. */
export function roundedPosition(lat: number, lng: number): Point {
  return { lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 }
}

const EARTH_KM = 6371

/** Great-circle distance in kilometres. */
export function distanceKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

const digits = (km: number) => ({
  maximumFractionDigits: km < 10 ? 1 : 0,
  minimumFractionDigits: km < 10 ? 1 : 0,
})

/** "2,1 km" (vi) / "2.1 km" (en): one decimal under 10 km, whole kilometres beyond. */
export function formatKm(km: number, intlLocale: string): string {
  return new Intl.NumberFormat(intlLocale, {
    style: 'unit',
    unit: 'kilometer',
    ...digits(km),
  }).format(km)
}

/** The same without its unit, for a place that writes the unit itself. */
export const formatKmNumber = (km: number, intlLocale: string) =>
  new Intl.NumberFormat(intlLocale, digits(km)).format(km)
