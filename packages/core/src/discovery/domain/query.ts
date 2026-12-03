import { DomainError } from '../../domain/context'
import { simplifyText } from '../../venue-truth/domain/normalize'
import { DiscoveryError } from './errors'

const DAY_MS = 86_400_000

export type LatLngPoint = { lat: number; lng: number }

export type SearchArea =
  | { kind: 'point'; center: LatLngPoint; radiusM: number }
  | {
      kind: 'box'
      center: LatLngPoint
      minLat: number
      minLng: number
      maxLat: number
      maxLng: number
    }

export type AreaInput = {
  lat?: number
  lng?: number
  radiusM?: number
  minLat?: number
  minLng?: number
  maxLat?: number
  maxLng?: number
}

export type AreaRules = {
  maxRadiusM: number
  defaultRadiusM: number
  /** Box limits; omit to refuse boxes. */
  maxBoxDeg?: number
  /** With no point and no box: null (allowed) instead of invalid_location. */
  optional?: boolean
}

export const MIN_RADIUS_M = 50

const isLat = (v: number) => Number.isFinite(v) && v >= -90 && v <= 90
const isLng = (v: number) => Number.isFinite(v) && v >= -180 && v <= 180
const given = (v: unknown) => v !== undefined && v !== null

/**
 * Turns raw location parameters into one search area, or refuses with a specific code:
 * invalid_location (half a point, a point and a box, out-of-range coordinates, a radius
 * without a point), radius_too_large, invalid_bbox (inverted or empty), bbox_too_large.
 */
export function parseArea(q: AreaInput, rules: AreaRules): SearchArea | null {
  const point = [q.lat, q.lng].filter(given).length
  const box = [q.minLat, q.minLng, q.maxLat, q.maxLng].filter(given).length
  if (point > 0 && box > 0) throw new DiscoveryError('invalid_location', 'Give a point or a box')
  if (point === 1) throw new DiscoveryError('invalid_location', 'lat and lng go together')
  if (point === 2) {
    if (!isLat(q.lat!) || !isLng(q.lng!)) {
      throw new DiscoveryError('invalid_location', 'Coordinates out of range')
    }
    const radiusM = q.radiusM ?? rules.defaultRadiusM
    if (!Number.isFinite(radiusM) || radiusM < MIN_RADIUS_M) {
      throw new DiscoveryError('invalid_location', `radiusM must be at least ${MIN_RADIUS_M}`)
    }
    if (radiusM > rules.maxRadiusM) {
      throw new DiscoveryError('radius_too_large', `radiusM must be at most ${rules.maxRadiusM}`)
    }
    return { kind: 'point', center: { lat: q.lat!, lng: q.lng! }, radiusM }
  }
  if (given(q.radiusM)) throw new DiscoveryError('invalid_location', 'radiusM needs lat and lng')
  if (box > 0) {
    if (rules.maxBoxDeg === undefined) {
      throw new DiscoveryError('invalid_location', 'This search takes a point, not a box')
    }
    if (box < 4) throw new DiscoveryError('invalid_bbox', 'A box needs all four corners')
    const { minLat, minLng, maxLat, maxLng } = q as Required<AreaInput>
    if (!isLat(minLat) || !isLat(maxLat) || !isLng(minLng) || !isLng(maxLng)) {
      throw new DiscoveryError('invalid_location', 'Coordinates out of range')
    }
    if (minLat >= maxLat || minLng >= maxLng) {
      throw new DiscoveryError('invalid_bbox', 'Box corners are inverted or the box is empty')
    }
    if (maxLat - minLat > rules.maxBoxDeg || maxLng - minLng > rules.maxBoxDeg) {
      throw new DiscoveryError(
        'bbox_too_large',
        `A box may span at most ${rules.maxBoxDeg} degrees`,
      )
    }
    return {
      kind: 'box',
      center: { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 },
      minLat,
      minLng,
      maxLat,
      maxLng,
    }
  }
  if (rules.optional) return null
  throw new DiscoveryError('invalid_location', 'Give lat/lng or a bounding box')
}

/** Accent-insensitive search text (both sides use simplifyText), or refuses when too short. */
export function parseSearchText(q: string | undefined): string | null {
  if (q === undefined) return null
  const text = simplifyText(q)
  if (text.replace(/ /g, '').length < 2) {
    throw new DiscoveryError('query_too_short', 'Search text needs at least 2 letters or digits')
  }
  return text
}

export function parsePriceRange(
  min: number | undefined,
  max: number | undefined,
): { min: number; max: number } | null {
  if (min === undefined && max === undefined) return null
  const lo = min ?? 0
  const hi = max ?? Number.MAX_SAFE_INTEGER
  for (const v of [lo, hi]) {
    if (!Number.isSafeInteger(v) || v < 0) {
      throw new DiscoveryError('invalid_price_range', 'Prices are whole, non-negative VND')
    }
  }
  if (lo > hi) throw new DiscoveryError('invalid_price_range', 'priceMinVnd > priceMaxVnd')
  return { min: lo, max: hi }
}

/**
 * Kick-off window. Defaults to now .. now + defaultDays; a `from` in the past starts now
 * (past posts are not open). Refuses windows that end before they start or in the past
 * (invalid_time_window) and windows longer than maxDays (time_window_too_large).
 */
export function parseTimeWindow(
  from: Date | undefined,
  to: Date | undefined,
  now: Date,
  rules: { defaultDays: number; maxDays: number },
): { from: Date; to: Date } {
  const start = from ?? now
  const end = to ?? new Date(Math.max(start.getTime(), now.getTime()) + rules.defaultDays * DAY_MS)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new DiscoveryError('invalid_time_window', 'Invalid date')
  }
  if (end.getTime() <= start.getTime()) {
    throw new DiscoveryError('invalid_time_window', '`to` must be after `from`')
  }
  if (end.getTime() <= now.getTime()) {
    throw new DiscoveryError('invalid_time_window', 'The window is in the past')
  }
  if (end.getTime() - start.getTime() > rules.maxDays * DAY_MS) {
    throw new DiscoveryError('time_window_too_large', `At most ${rules.maxDays} days`)
  }
  return { from: start.getTime() < now.getTime() ? now : start, to: end }
}

export function parseLimit(limit: number | undefined, max: number, fallback: number): number {
  const n = limit ?? fallback
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new DomainError('validation_failed', `limit must be between 1 and ${max}`)
  }
  return n
}
