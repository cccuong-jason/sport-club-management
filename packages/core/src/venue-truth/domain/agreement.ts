import type {
  LocationValue,
  ObservationField,
  OpeningHoursValue,
  PriceValue,
  SportValue,
} from '@scm/contract'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from './config'
import { distanceM } from './geo'
import { hoursOverlap } from './hours'
import {
  addressSimilarity,
  canonicalJson,
  nameSimilarity,
  normalizeWebsite,
  shortHash,
  toE164,
} from './normalize'

const geocodeRadius = (l: LocationValue) => (l.method === 'geocode' ? (l.accuracyM ?? 0) : 0)

function samePhone(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const na = toE164(a)
  return na !== null && na === toE164(b)
}

function sameSet(a: unknown, b: unknown) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false
  const sa = new Set(a.map(String))
  const sb = new Set(b.map(String))
  return sa.size === sb.size && [...sa].every((x) => sb.has(x))
}

/**
 * Do two observed values of the same field say the same thing? Tolerant where sources
 * are naturally imprecise: prices within a tolerance, hours that mostly overlap,
 * locations within 50 m, phones after E.164 normalization, names after normalization.
 */
export function valuesAgree(
  field: ObservationField,
  a: unknown,
  b: unknown,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): boolean {
  const t = cfg.agreement
  switch (field) {
    case 'name':
      return (
        typeof a === 'string' &&
        typeof b === 'string' &&
        (a.trim().toLowerCase() === b.trim().toLowerCase() ||
          nameSimilarity(a, b) >= t.nameSimilarity)
      )
    case 'address':
      return (
        typeof a === 'string' &&
        typeof b === 'string' &&
        addressSimilarity(a, b) >= t.addressSimilarity
      )
    case 'location': {
      // A geocoded pin only says "somewhere within my radius" (ADR 0037): it agrees with
      // any pin inside that radius instead of forming a rival cluster of its own.
      const la = a as LocationValue
      const lb = b as LocationValue
      const slack = Math.max(geocodeRadius(la), geocodeRadius(lb))
      return distanceM(la, lb) <= Math.max(t.locationM, slack)
    }
    case 'phone':
    case 'zalo':
      return samePhone(a, b)
    case 'website':
      return (
        typeof a === 'string' &&
        typeof b === 'string' &&
        normalizeWebsite(a) === normalizeWebsite(b)
      )
    case 'price': {
      const pa = a as PriceValue
      const pb = b as PriceValue
      if (pa.unit !== pb.unit) return false
      const diff = Math.abs(pa.amountVnd - pb.amountVnd)
      return (
        diff <= t.priceAbsoluteVnd || diff <= t.priceRelative * Math.max(pa.amountVnd, pb.amountVnd)
      )
    }
    case 'opening_hours':
      return hoursOverlap(a as OpeningHoursValue, b as OpeningHoursValue) >= t.hoursOverlap
    case 'pitch_types':
      return sameSet(a, b)
    case 'sport': {
      const sa = a as SportValue
      const sb = b as SportValue
      if (sa.sport !== sb.sport || sa.attr !== sb.attr) return false
      if (sa.attr === 'hours' && sb.attr === 'hours') {
        return hoursOverlap(sa.value, sb.value) >= t.hoursOverlap
      }
      return sa.value === sb.value
    }
    case 'pitch_count':
    case 'surface':
    case 'lighting':
    case 'parking':
    case 'status':
    case 'photo':
      return canonicalJson(a) === canonicalJson(b)
  }
}

/**
 * Some fields hold several independent facts per venue. Their key splits observations
 * into separate facts: a price slot per pitch type (or, for sports other than football, per
 * sport), day type and time window; one fact per photo; one per attribute of a sport. Single-valued fields use ''.
 */
export function factKeyOf(field: ObservationField, value: unknown): string {
  if (field === 'price') {
    const p = value as PriceValue
    const what = p.sport && p.sport !== 'football' ? p.sport : p.pitchType
    return `${what}|${p.dayType}|${p.from}-${p.to}`
  }
  if (field === 'sport') {
    const s = value as SportValue
    return `${s.sport}|${s.attr}`
  }
  if (field === 'photo') return shortHash(canonicalJson(value))
  return ''
}

const canonicalHours = (hours: OpeningHoursValue): OpeningHoursValue =>
  hours.map((r) => ({
    days: [...new Set(r.days)].sort((a, b) => a - b),
    open: r.open,
    close: r.close,
  }))

/**
 * Canonical stored form of a validated value, so equal statements hash equally:
 * phones in E.164, sets sorted and de-duplicated, text trimmed.
 */
export function normalizeObservationValue(field: ObservationField, value: unknown): unknown {
  switch (field) {
    case 'phone':
    case 'zalo':
      return typeof value === 'string' ? (toE164(value) ?? value) : value
    case 'pitch_types':
      return Array.isArray(value) ? [...new Set(value.map(String))].sort() : value
    case 'opening_hours':
      return Array.isArray(value) ? canonicalHours(value as OpeningHoursValue) : value
    case 'sport': {
      const s = value as SportValue
      return s.attr === 'hours' ? { ...s, value: canonicalHours(s.value) } : s
    }
    case 'price': {
      // A football price never names its sport, so it hashes like the rows from before ADR 0058.
      const { sport, ...rest } = value as PriceValue
      return sport && sport !== 'football' ? { ...rest, sport } : rest
    }
    case 'location': {
      const l = value as LocationValue
      return {
        lat: l.lat,
        lng: l.lng,
        accuracyM: l.accuracyM ?? null,
        // Only geocoded pins carry these (ADR 0037); a surveyed pin keeps its old hash.
        ...(l.method === 'geocode' ? { method: l.method, level: l.level } : {}),
      }
    }
    case 'name':
    case 'address':
    case 'website':
    case 'photo':
      return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value
    default:
      return value
  }
}
