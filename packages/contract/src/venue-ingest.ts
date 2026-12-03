import { z } from 'zod'

/*
 * Shared ingest contract between the venue truth domain and the crawler.
 * Names are fixed; only optional fields may be added.
 */

/** Where an observation came from. Reliability priors per kind live in @scm/core. */
export const sourceKind = z.enum([
  'google_places',
  'osm',
  'web_page',
  'facebook_page',
  'tiktok',
  'directory_site',
  'zalo_inquiry',
  'player_checkin',
  'owner',
  'operator',
  /** An operator's Zalo/SMS/phone inquiry to the venue (remote verification, ADR 0028). */
  'operator_inquiry',
  /** A signed-in player's report ("closed", "wrong price"...); low weight (ADR 0028). */
  'player_report',
])
export type SourceKind = z.infer<typeof sourceKind>

/** Which fact about a venue an observation is about. */
export const observationField = z.enum([
  'name',
  'address',
  'location',
  'phone',
  'zalo',
  'website',
  'price',
  'opening_hours',
  'pitch_types',
  'pitch_count',
  'surface',
  'lighting',
  'parking',
  'status',
  'photo',
])
export type ObservationField = z.infer<typeof observationField>

/** 'HH:MM' on a 24h clock; '24:00' is allowed as an end of day. */
export const clockTime = z
  .string()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'Expected HH:MM (00:00-24:00)')

export const pitchType = z.enum(['5', '7', '11', 'other'])
export type PitchType = z.infer<typeof pitchType>

export const venueOperatingStatus = z.enum(['open', 'temporarily_closed', 'closed'])
export type VenueOperatingStatus = z.infer<typeof venueOperatingStatus>

export const pitchSurface = z.enum(['artificial_grass', 'natural_grass', 'hard_court', 'other'])
export type PitchSurface = z.infer<typeof pitchSurface>

/** E.164 phone number (+84... for Vietnam). Sources normalize before sending. */
export const e164Phone = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Expected an E.164 phone number')

export const locationValue = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().nullable(),
})
export type LocationValue = z.infer<typeof locationValue>

export const priceValue = z.object({
  pitchType,
  dayType: z.enum(['weekday', 'weekend', 'any']),
  from: clockTime,
  to: clockTime,
  amountVnd: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  unit: z.enum(['hour', 'match']),
})
export type PriceValue = z.infer<typeof priceValue>

export const openingHoursValue = z
  .array(
    z.object({
      days: z.array(z.number().int().min(0).max(6)).min(1).describe('0 = Sunday ... 6 = Saturday'),
      open: clockTime,
      close: clockTime,
    }),
  )
  .min(1)
export type OpeningHoursValue = z.infer<typeof openingHoursValue>

/** Provenance shared by every observation. */
const observationMeta = {
  source: sourceKind,
  /** Stable id within the source (place_id, URL, OSM id...). */
  sourceRef: z.string().trim().min(1).max(2048),
  /** When the source says it was true (post date, review date...). ISO 8601. */
  observedAt: z.iso.datetime({ offset: true }),
  /** When we fetched it. ISO 8601. */
  fetchedAt: z.iso.datetime({ offset: true }),
  /** Storage key of the raw snapshot or photo. Never exposed publicly. */
  evidenceKey: z.string().max(1024).nullable(),
  /** e.g. 'places-v1', 'llm-haiku-5.5@prompt-v1'. */
  extractor: z.string().max(200).nullable(),
  /** 0..1, from the extractor itself. */
  extractorConfidence: z.number().min(0).max(1).nullable(),
  /**
   * Optional (added by the venue truth domain): hash of the normalized source text or
   * evidence bytes. Observations with the same hash count as one independent source
   * (directories copying each other).
   */
  evidenceHash: z.string().min(1).max(128).nullish(),
}

const obs = <F extends ObservationField, V extends z.ZodType>(field: F, value: V) =>
  z.object({ field: z.literal(field), value, ...observationMeta })

const shortText = z.string().trim().min(1).max(300)

/**
 * Photos are shown publicly by their original URL (owner decision, ADR 0015), so only an
 * absolute http(s) URL is accepted: no storage keys, data: or javascript: URLs.
 */
const photoUrl = z.url({ protocol: /^https?$/, hostname: z.regexes.domain }).max(2048)

export const observationInput = z.discriminatedUnion('field', [
  obs('name', shortText),
  obs('address', z.string().trim().min(1).max(500)),
  obs('location', locationValue),
  obs('phone', e164Phone),
  obs('zalo', e164Phone),
  obs('website', z.url().max(2048)),
  obs('price', priceValue),
  obs('opening_hours', openingHoursValue),
  obs('pitch_types', z.array(pitchType).min(1)),
  obs('pitch_count', z.number().int().min(1).max(200)),
  obs('surface', pitchSurface),
  obs('lighting', z.boolean()),
  obs('parking', z.boolean()),
  obs('status', venueOperatingStatus),
  obs('photo', photoUrl),
])
export type ObservationInput = z.infer<typeof observationInput>

export const venueCandidate = z
  .object({
    source: sourceKind,
    sourceRef: z.string().trim().min(1).max(2048),
    fetchedAt: z.iso.datetime({ offset: true }),
    /** Must include name; location if known. */
    observations: z.array(observationInput).min(1).max(500),
  })
  .refine((c) => c.observations.some((o) => o.field === 'name'), {
    message: 'A candidate must include a name observation',
    path: ['observations'],
  })
export type VenueCandidate = z.infer<typeof venueCandidate>
