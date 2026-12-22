import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { clubs, users } from './schema'
import { venues } from './venue-schema'

/*
 * Discovery (ADR 0027). Two kinds of tables:
 *
 * - Read models (global, like venues): venue_search and venue_search_prices are a
 *   projection of venues + venue_facts shaped for the search query. Rebuildable at any
 *   time by refreshVenueSearch(); written by scm_venue_writer, read by scm_app.
 * - Club-owned inputs: club_discovery_profiles (home location, opt-in) and club_blocks.
 *   club_id + forced RLS, like every tenant table; a discoverable profile is readable by
 *   other clubs (distances only ever leave the database, never the coordinates), and a
 *   block row is readable by the blocked club so its own searches can exclude the blocker.
 *
 * Enum-like columns are text + CHECK (mirrored by Zod enums in the contract, parity-tested).
 */

/** PostGIS geography(Point, 4326); drizzle-kit quotes it, unquote in the generated SQL. */
const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType: () => 'geography(Point,4326)',
})

/** Postgres int4multirange: minutes of the week (Sunday 00:00 = 0, 10080 = end of Saturday). */
const weekMinutes = customType<{ data: string; driverData: string }>({
  dataType: () => 'int4multirange',
})

const tstz = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => tstz('created_at').notNull().defaultNow()
const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** Values of the venue trust status (VenueStatus in the contract). */
export const VENUE_STATUS_VALUES = [
  'verified',
  'multi_source',
  'unverified',
  'possibly_closed',
  'owner_claimed',
] as const
/** Venue pitch types (PitchType in the contract). */
export const VENUE_PITCH_TYPE_VALUES = ['5', '7', '11', 'other'] as const
/** Sports a venue can offer (VenueSport in the contract, ADR 0058). */
export const VENUE_SPORT_VALUES = [
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
] as const
/** Match pitch types (MatchPitchType in the contract). */
export const MATCH_PITCH_TYPE_VALUES = [
  'five_a_side',
  'seven_a_side',
  'eleven_a_side',
  'futsal',
] as const

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '))

/** One row per venue with a known location. Derived; see refreshVenueSearch(). */
export const venueSearch = pgTable(
  'venue_search',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    /** The generated label of a venue nobody named (ADR 0040); null when `name` is real. */
    nameLabel: jsonb('name_label'),
    /** simplifyText(name, else the label's place): lowercase ASCII, no accents or punctuation. */
    nameSearch: text('name_search').notNull(),
    location: geographyPoint('location').notNull(),
    status: text('status').notNull(),
    confidence: real('confidence').notNull(),
    /** Share of the key facts that are known (0..1). */
    completeness: real('completeness').notNull(),
    pitchTypes: text('pitch_types')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Every sport known at the venue; rows from before ADR 0058 are football. */
    sports: text('sports')
      .array()
      .notNull()
      .default(sql`'{football}'::text[]`),
    /** When the venue is open, as minutes of the week (local time); null = unknown. */
    openHours: weekMinutes('open_hours'),
    priceFromVnd: bigint('price_from_vnd', { mode: 'number' }),
    priceFromUnit: text('price_from_unit'),
    priceFromPitchType: text('price_from_pitch_type'),
    priceFromSport: text('price_from_sport'),
    lastVerifiedAt: tstz('last_verified_at'),
    /** Newest of last verification and last observation: feeds the freshness score. */
    freshAt: tstz('fresh_at'),
    /** Newest source change folded in (venues.updated_at, venue_facts.updated_at). */
    sourceUpdatedAt: tstz('source_updated_at').notNull(),
    refreshedAt: tstz('refreshed_at').notNull().defaultNow(),
  },
  (t) => [
    index('venue_search_location_gist').using('gist', t.location),
    index('venue_search_name_trgm').using('gin', t.nameSearch.op('gin_trgm_ops')),
    check('venue_search_status_ck', sql`${t.status} in (${inList(VENUE_STATUS_VALUES)})`),
    check('venue_search_confidence_ck', sql`${t.confidence} >= 0 and ${t.confidence} <= 1`),
    check('venue_search_completeness_ck', sql`${t.completeness} >= 0 and ${t.completeness} <= 1`),
    check(
      'venue_search_pitch_types_ck',
      sql`${t.pitchTypes} <@ array[${inList(VENUE_PITCH_TYPE_VALUES)}]::text[]`,
    ),
    check(
      'venue_search_sports_ck',
      sql`cardinality(${t.sports}) > 0
        and ${t.sports} <@ array[${inList(VENUE_SPORT_VALUES)}]::text[]`,
    ),
    check(
      'venue_search_price_sport_ck',
      sql`${t.priceFromSport} is null or (${t.priceFromVnd} is not null
        and ${t.priceFromSport} in (${inList(VENUE_SPORT_VALUES)}))`,
    ),
    check(
      'venue_search_price_ck',
      sql`(${t.priceFromVnd} is null and ${t.priceFromUnit} is null and ${t.priceFromPitchType} is null)
        or (${t.priceFromVnd} >= 0 and ${t.priceFromUnit} in ('hour', 'match')
            and ${t.priceFromPitchType} in (${inList(VENUE_PITCH_TYPE_VALUES)}))`,
    ),
  ],
)

/** One row per price fact of a searchable venue, with the week minutes it applies to. */
export const venueSearchPrices = pgTable(
  'venue_search_prices',
  {
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venueSearch.venueId, { onDelete: 'cascade' }),
    /** The price fact's key in venue_facts. */
    factKey: text('fact_key').notNull(),
    pitchType: text('pitch_type').notNull(),
    sport: text('sport').notNull().default('football'),
    weekMinutes: weekMinutes('week_minutes').notNull(),
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    unit: text('unit').notNull(),
  },
  (t) => [
    primaryKey({ name: 'venue_search_prices_pk', columns: [t.venueId, t.factKey] }),
    check(
      'venue_search_prices_pitch_ck',
      sql`${t.pitchType} in (${inList(VENUE_PITCH_TYPE_VALUES)})`,
    ),
    check('venue_search_prices_sport_ck', sql`${t.sport} in (${inList(VENUE_SPORT_VALUES)})`),
    check('venue_search_prices_amount_ck', sql`${t.amountVnd} >= 0`),
    check('venue_search_prices_unit_ck', sql`${t.unit} in ('hour', 'match')`),
  ],
)

/** A club's discovery settings. One per club; club-owned. */
export const clubDiscoveryProfiles = pgTable(
  'club_discovery_profiles',
  {
    clubId: uuid('club_id')
      .primaryKey()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    discoverable: boolean('discoverable').notNull().default(false),
    /** The club's usual pitch. Only distances to it are ever shown to other clubs. */
    homeLocation: geographyPoint('home_location').notNull(),
    areaLabel: text('area_label'),
    pitchTypes: text('pitch_types')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('club_discovery_profiles_home_gist')
      .using('gist', t.homeLocation)
      .where(sql`${t.discoverable}`),
    check(
      'club_discovery_profiles_pitch_types_ck',
      sql`${t.pitchTypes} <@ array[${inList(MATCH_PITCH_TYPE_VALUES)}]::text[]`,
    ),
    check(
      'club_discovery_profiles_area_ck',
      sql`${t.areaLabel} is null or char_length(${t.areaLabel}) between 1 and 120`,
    ),
  ],
)

/** club_id blocked blocked_club_id: neither sees the other in discovery. */
export const clubBlocks = pgTable(
  'club_blocks',
  {
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    blockedClubId: uuid('blocked_club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'club_blocks_pk', columns: [t.clubId, t.blockedClubId] }),
    index('club_blocks_blocked_idx').on(t.blockedClubId),
    check('club_blocks_not_self_ck', sql`${t.clubId} <> ${t.blockedClubId}`),
  ],
)

/** Club-owned discovery tables (RLS on club_id, plus the cross-club read rules above). */
export const DISCOVERY_CLUB_TABLES = ['club_discovery_profiles', 'club_blocks'] as const

/** Global read models (scm_app reads, scm_venue_writer writes). */
export const DISCOVERY_READ_MODELS = ['venue_search', 'venue_search_prices'] as const
