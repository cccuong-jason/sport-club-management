import {
  openingHoursValue,
  pitchType as pitchTypeSchema,
  priceValue,
  type GeneratedNameLabel,
  type ObservationField,
  type PitchType,
  type VenueSport,
  type VenueStatus,
} from '@scm/contract'
import { simplifyText } from '../../venue-truth/domain/normalize'
import { sportOfPrice, venueSportsOf } from '../../venue-truth/domain/sports'
import { DEFAULT_DISCOVERY_CONFIG } from './config'
import { openingWeekIntervals, priceWeekIntervals, toMultirange } from './week-minutes'

/** A venue as the projection reads it (public venue tables only). */
export type ProjectionVenue = {
  id: string
  slug: string
  name: string
  /** Set when nobody named the venue (ADR 0040): `name` is then empty. */
  nameLabel?: GeneratedNameLabel | null
  status: VenueStatus
  confidence: number
  lat: number | null
  lng: number | null
  lastVerifiedAt: Date | null
  lastActivityAt: Date | null
  updatedAt: Date
}

export type ProjectionFact = {
  field: ObservationField
  factKey: string
  value: unknown
  confidence: number
  updatedAt: Date
}

export type VenueSearchRow = {
  venueId: string
  slug: string
  name: string
  nameLabel: GeneratedNameLabel | null
  nameSearch: string
  lat: number
  lng: number
  status: VenueStatus
  confidence: number
  completeness: number
  pitchTypes: PitchType[]
  sports: VenueSport[]
  /** int4multirange literal, or null when the hours are unknown. */
  openHours: string | null
  priceFrom: {
    amountVnd: number
    unit: 'hour' | 'match'
    pitchType: PitchType
    sport: VenueSport
  } | null
  lastVerifiedAt: Date | null
  freshAt: Date | null
  sourceUpdatedAt: Date
}

export type VenueSearchPriceRow = {
  venueId: string
  factKey: string
  pitchType: PitchType
  sport: VenueSport
  weekMinutes: string
  amountVnd: number
  unit: 'hour' | 'match'
}

/** Key facts whose presence makes a venue page useful; completeness is the share known. */
export const COMPLETENESS_FACTS = [
  'address',
  'contact',
  'price',
  'opening_hours',
  'pitch_types',
  'photo',
] as const

const newest = (...ds: (Date | null)[]) =>
  ds.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null)

/**
 * Builds the search row of one venue from its public facts (pure). Facts below
 * `minFactConfidence` are ignored, as are values that do not have their ingest shape.
 * Venues without a location are not searchable: returns null.
 */
export function buildVenueSearchRow(
  v: ProjectionVenue,
  facts: readonly ProjectionFact[],
  minFactConfidence: number = DEFAULT_DISCOVERY_CONFIG.minFactConfidence,
): { row: VenueSearchRow; prices: VenueSearchPriceRow[] } | null {
  if (v.lat === null || v.lng === null) return null
  const usable = facts.filter((f) => f.confidence >= minFactConfidence)
  const present = new Set<string>()
  const pitchTypes = new Set<PitchType>()
  const prices: VenueSearchPriceRow[] = []
  let openHours: string | null = null

  for (const f of usable) {
    switch (f.field) {
      case 'address':
      case 'photo':
        present.add(f.field)
        break
      case 'phone':
      case 'zalo':
        present.add('contact')
        break
      case 'pitch_types': {
        const list = Array.isArray(f.value) ? f.value : []
        for (const p of list) {
          const parsed = pitchTypeSchema.safeParse(p)
          if (parsed.success) pitchTypes.add(parsed.data)
        }
        if (list.length > 0) present.add('pitch_types')
        break
      }
      case 'opening_hours': {
        const parsed = openingHoursValue.safeParse(f.value)
        if (parsed.success) {
          openHours = toMultirange(openingWeekIntervals(parsed.data))
          present.add('opening_hours')
        }
        break
      }
      case 'price': {
        const parsed = priceValue.safeParse(f.value)
        if (!parsed.success) break
        const p = parsed.data
        const sport = sportOfPrice(p)
        // A pitch size is about football; other sports carry the placeholder `other`.
        if (sport === 'football') pitchTypes.add(p.pitchType)
        prices.push({
          venueId: v.id,
          factKey: f.factKey,
          pitchType: p.pitchType,
          sport,
          weekMinutes: toMultirange(priceWeekIntervals(p)),
          amountVnd: p.amountVnd,
          unit: p.unit,
        })
        present.add('price')
        break
      }
      // Knowing the courts of a sport is what knowing the pitch sizes is for football.
      case 'sport':
        present.add('pitch_types')
        break
      default:
        break
    }
  }

  prices.sort((a, b) => a.amountVnd - b.amountVnd || (a.factKey < b.factKey ? -1 : 1))
  const cheapest = prices[0]
  const sourceUpdatedAt = newest(v.updatedAt, ...facts.map((f) => f.updatedAt)) ?? v.updatedAt
  return {
    row: {
      venueId: v.id,
      slug: v.slug,
      name: v.name,
      nameLabel: v.nameLabel ?? null,
      // An unnamed venue is found by the place its label names ("near Lotus Street").
      nameSearch: simplifyText(v.name || v.nameLabel?.params.place || ''),
      lat: v.lat,
      lng: v.lng,
      status: v.status,
      confidence: Math.min(1, Math.max(0, v.confidence)),
      completeness: present.size / COMPLETENESS_FACTS.length,
      pitchTypes: [...pitchTypes].sort(),
      sports: venueSportsOf(usable),
      openHours,
      priceFrom: cheapest
        ? {
            amountVnd: cheapest.amountVnd,
            unit: cheapest.unit,
            pitchType: cheapest.pitchType,
            sport: cheapest.sport,
          }
        : null,
      lastVerifiedAt: v.lastVerifiedAt,
      freshAt: newest(v.lastVerifiedAt, v.lastActivityAt),
      sourceUpdatedAt,
    },
    prices,
  }
}
