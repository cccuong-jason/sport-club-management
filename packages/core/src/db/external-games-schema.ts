import { venueSport } from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { venues } from './venue-schema'

/*
 * Open games listed on other sites (ADR 0074): facts of the game only, one row per source URL.
 * Global public data: no club_id, no personal data, and no column where a title, a person, a
 * contact, a picture or a note could go. Apart from `games` on purpose: nothing joins the two.
 * Written by the worker as scm_crawler, read as scm_app. Rows go when the game is over.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true })
const SPORTS = venueSport.options.map((s) => `'${s}'`).join(', ')

export const externalGames = pgTable(
  'external_games',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Id in the crawler's config/game-sources.json. */
    source: text('source').notNull(),
    sourceName: text('source_name').notNull(),
    /** The identity. */
    sourceUrl: text('source_url').notNull(),
    sport: text('sport').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    venueName: text('venue_name'),
    ward: text('ward'),
    district: text('district'),
    province: text('province'),
    /** ProvinceId of `province`, for the filter; null when we do not know the name. */
    provinceId: text('province_id'),
    level: text('level'),
    priceMinVnd: bigint('price_min_vnd', { mode: 'number' }),
    priceMaxVnd: bigint('price_max_vnd', { mode: 'number' }),
    freePlaces: integer('free_places'),
    /** Our venue, when the match is sure. */
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
    /** When the source last said that the game is open. */
    readAt: ts('read_at').notNull(),
  },
  (t) => [
    unique('external_games_source_url_key').on(t.sourceUrl),
    index('external_games_start_idx').on(t.startsAt, t.id),
    index('external_games_ends_idx').on(t.endsAt),
    index('external_games_venue_idx').on(t.venueId),
    check('external_games_source_ck', sql.raw(`source ~ '^[a-z][a-z0-9_]{1,40}$'`)),
    check(
      'external_games_url_ck',
      sql.raw(`source_url ~ '^https://' and length(source_url) <= 300`),
    ),
    check('external_games_sport_ck', sql.raw(`sport in (${SPORTS})`)),
    check('external_games_time_ck', sql`${t.startsAt} < ${t.endsAt}`),
    check('external_games_province_ck', sql.raw(`province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'`)),
    check(
      'external_games_price_ck',
      sql`(${t.priceMinVnd} is null) = (${t.priceMaxVnd} is null) and (${t.priceMinVnd} is null or ${t.priceMinVnd} between 0 and ${t.priceMaxVnd})`,
    ),
    check('external_games_free_ck', sql`${t.freePlaces} >= 0`),
  ],
)

export const EXTERNAL_GAME_TABLES = ['external_games'] as const
