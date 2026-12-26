/*
 * Location in URLs stays out of analytics and error reports (ADR 0055). The Games map keeps its
 * view in the URL (`box=minLat,minLng,maxLat,maxLng`) so a view can be shared and reloaded; after
 * "near me" that box is near the player. It is already coarse (the map centres on a point
 * rounded to about 1 km), but PostHog and Sentry have no need for it at all, so both drop it
 * before anything leaves the browser.
 */

/** Query parameters that carry a place: near the player's position, or the area they picked. */
export const LOCATION_PARAMS = ['box', 'lat', 'lng', 'area', 'city'] as const

const DROP = new Set<string>(LOCATION_PARAMS)

/** A URL or path with the location parameters removed; anything else unchanged. */
export function scrubLocation(value: string): string {
  const q = value.indexOf('?')
  if (q < 0 || !value.includes('=')) return value
  const h = value.indexOf('#', q)
  const query = value.slice(q + 1, h < 0 ? undefined : h)
  const kept = query.split('&').filter((part) => !DROP.has(part.split('=', 1)[0] ?? ''))
  if (kept.length === query.split('&').length) return value
  const hash = h < 0 ? '' : value.slice(h)
  return value.slice(0, q) + (kept.length ? `?${kept.join('&')}` : '') + hash
}

/** Scrubs every string in plain objects and arrays (event payloads), to a bounded depth. */
export function scrubDeep<T>(value: T, depth = 6): T {
  if (typeof value === 'string') return scrubLocation(value) as T
  if (depth <= 0 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth - 1)) as T
  const proto = Object.getPrototypeOf(value) as unknown
  if (proto !== Object.prototype && proto !== null) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v, depth - 1)
  return out as T
}
