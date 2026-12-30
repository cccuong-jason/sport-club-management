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
  /**
   * Overture's Places (ADR 0073). Every record is one origin, whoever is behind it (Meta,
   * Foursquare...); its facts only fill what no other source states.
   */
  'overture',
  'zalo_inquiry',
  'player_checkin',
  'owner',
  'operator',
  /** An operator's Zalo/SMS/phone inquiry to the venue (remote verification, ADR 0028). */
  'operator_inquiry',
  /** A signed-in player's report ("closed", "wrong price"...); low weight (ADR 0028). */
  'player_report',
  /** A pin computed from the venue's address by a geocoder (Nominatim; ADR 0037). */
  'geocoder',
  /**
   * The LLM judge's reading of stored snapshots (ADR 0045). Derived from other sources'
   * evidence: never an independent witness, never a closure signal, low weight. Written only
   * by the judge, never accepted from ingest.
   */
  'llm_assessment',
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
  /** One attribute of one sport the venue offers (ADR 0058), keyed by sport and attribute. */
  'sport',
])
export type ObservationField = z.infer<typeof observationField>

/** 'HH:MM' on a 24h clock; '24:00' is allowed as an end of day. */
export const clockTime = z
  .string()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'Expected HH:MM (00:00-24:00)')

export const pitchType = z.enum(['5', '7', '11', 'other'])
export type PitchType = z.infer<typeof pitchType>

/**
 * The sports a venue can offer (ADR 0058): the ids of the `sports` reference table (ADR 0052).
 * A venue without any `sport` fact is a football venue: everything collected before sports
 * existed was.
 */
export const venueSport = z.enum([
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
])
export type VenueSport = z.infer<typeof venueSport>

/** What a court is made of; wider than `pitchSurface`, which describes football pitches. */
export const courtSurface = z.enum([
  'artificial_grass',
  'natural_grass',
  'hard_court',
  'acrylic',
  'clay',
  'wood',
  'synthetic_mat',
  'concrete',
  'sand',
  'other',
])
export type CourtSurface = z.infer<typeof courtSurface>

/** indoor: in a hall. covered: outdoors under a roof. outdoor: open air. */
export const courtCover = z.enum(['indoor', 'covered', 'outdoor'])
export type CourtCover = z.infer<typeof courtCover>

export const venueOperatingStatus = z.enum(['open', 'temporarily_closed', 'closed'])
export type VenueOperatingStatus = z.infer<typeof venueOperatingStatus>

export const pitchSurface = z.enum(['artificial_grass', 'natural_grass', 'hard_court', 'other'])
export type PitchSurface = z.infer<typeof pitchSurface>

/** E.164 phone number (+84... for Vietnam). Sources normalize before sending. */
export const e164Phone = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Expected an E.164 phone number')

/**
 * How precisely a geocoded pin matched the address (ADR 0037): the house (or the venue
 * itself), the street, the ward or commune, a former district, or only the province.
 */
export const geocodeLevel = z.enum(['house', 'street', 'ward', 'district', 'province'])
export type GeocodeLevel = z.infer<typeof geocodeLevel>

export const locationValue = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().nullable(),
  /**
   * Optional (ADR 0037): `survey` for a pin a source placed on the map, `geocode` for one
   * computed from an address. Absent means `survey`.
   */
  method: z.enum(['survey', 'geocode']).optional(),
  /** Optional (ADR 0037): the address level a geocoded pin matched. */
  level: geocodeLevel.optional(),
})
export type LocationValue = z.infer<typeof locationValue>

/** A pin coarser than this (metres) is never treated as the venue's exact spot (ADR 0037). */
export const PRECISE_LOCATION_MAX_M = 300

/**
 * Is this pin the venue's spot, or only an area around it? Surveyed pins (a source put them on
 * a map) are precise unless they declare a large accuracy. Geocoded pins are precise only when
 * they matched the house or the street and their radius is small: a ward or province centroid
 * must never pass a distance or area check as if it were exact.
 */
export function isPreciseLocation(v: Pick<LocationValue, 'accuracyM' | 'method' | 'level'>) {
  const radiusOk = v.accuracyM == null || v.accuracyM <= PRECISE_LOCATION_MAX_M
  if (v.method !== 'geocode') return radiusOk
  return (v.level === 'house' || v.level === 'street') && radiusOk
}

export const priceValue = z.object({
  pitchType,
  dayType: z.enum(['weekday', 'weekend', 'any']),
  from: clockTime,
  to: clockTime,
  amountVnd: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  unit: z.enum(['hour', 'match']),
  /**
   * Optional (ADR 0058): the sport the price is for; absent means football, whose rows keep
   * their pitch size. Every other sport uses pitchType `other`.
   */
  sport: venueSport.optional(),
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

/**
 * One attribute of one sport at a venue (ADR 0058). Separate facts, so two sources that each
 * know a part never contradict each other: `offered` says the sport can be played there,
 * the rest describe its courts.
 */
export const sportValue = z.discriminatedUnion('attr', [
  z.object({ sport: venueSport, attr: z.literal('offered'), value: z.literal(true) }),
  z.object({
    sport: venueSport,
    attr: z.literal('courts'),
    value: z.number().int().min(1).max(200),
  }),
  z.object({ sport: venueSport, attr: z.literal('surface'), value: courtSurface }),
  z.object({ sport: venueSport, attr: z.literal('cover'), value: courtCover }),
  z.object({ sport: venueSport, attr: z.literal('hours'), value: openingHoursValue }),
])
export type SportValue = z.infer<typeof sportValue>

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
  /**
   * Optional (ADR 0048): registry id of the crawl source that produced it (`commoncrawl`,
   * `thegioithethao`...). Sources on probation in the registry neither corroborate nor
   * publish; observations without an origin are never on probation.
   */
  origin: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .nullish(),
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
  obs('sport', sportValue),
])
export type ObservationInput = z.infer<typeof observationInput>

/**
 * A display label for a venue nobody named (ADR 0040): a message key under
 * `VenueName.generated` with the place it refers to, rendered by the client in its locale.
 * Never a name: it is not an observation, never name evidence for entity resolution, and any
 * real name from any source wins over it.
 */
export const GeneratedNameKey = z.enum([
  /** "Football pitch near <street>": the nearest named street within a short radius. */
  'nearStreet',
  /** "Football pitch near <landmark>": a named school, temple, market, park... nearby. */
  'nearLandmark',
  /** "Football pitch in <ward, village or province>": nothing named close by. */
  'inLocality',
])
export type GeneratedNameKey = z.infer<typeof GeneratedNameKey>

export const GeneratedNameLabel = z.object({
  key: GeneratedNameKey,
  params: z.object({ place: z.string().trim().min(1).max(200) }).strict(),
})
export type GeneratedNameLabel = z.infer<typeof GeneratedNameLabel>

/** Where a venue's display name comes from: a source's name, or a generated label. */
export const VenueNameSource = z.enum(['observed', 'generated'])
export type VenueNameSource = z.infer<typeof VenueNameSource>

export const venueCandidate = z
  .object({
    source: sourceKind,
    sourceRef: z.string().trim().min(1).max(2048),
    fetchedAt: z.iso.datetime({ offset: true }),
    /** Must include name (or carry a `nameLabel`); location if known. */
    observations: z.array(observationInput).min(1).max(500),
    /**
     * Optional (ADR 0040): the generated label of an unnamed venue. Only a candidate without a
     * name observation may carry one; it never becomes the name of a venue that has one.
     */
    nameLabel: GeneratedNameLabel.optional(),
  })
  .refine((c) => c.observations.some((o) => o.field === 'name') || c.nameLabel !== undefined, {
    message: 'A candidate must include a name observation or a generated name label',
    path: ['observations'],
  })
  .refine((c) => c.nameLabel === undefined || !c.observations.some((o) => o.field === 'name'), {
    message: 'A named candidate cannot carry a generated name label',
    path: ['nameLabel'],
  })
  .refine(
    (c) =>
      c.source !== 'llm_assessment' && c.observations.every((o) => o.source !== 'llm_assessment'),
    {
      message: 'LLM assessments are written by the judge, not ingested',
      path: ['source'],
    },
  )
export type VenueCandidate = z.infer<typeof venueCandidate>
