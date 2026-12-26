import { MapAreaKind } from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  check,
  customType,
  doublePrecision,
  index,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'

/*
 * Areas of the map (ADR 0067): the 34 provinces and 3,321 wards, communes and special zones by
 * GSO code, with OpenStreetMap's outline where it has one. Global public data: no club_id, no
 * personal data. A projection the worker rebuilds from the cached extract
 * (area_outlines_refresh), written as scm_venue_writer and read as scm_app.
 *
 * The outlines are derived from OSM (ODbL 1.0) and stay in this table of their own.
 */

/** drizzle-kit quotes types it does not know: unquote them in the generated SQL. */
const multiPolygon = customType<{ data: string; driverData: string }>({
  dataType: () => 'geometry(MultiPolygon,4326)',
})
const multiLine = customType<{ data: string; driverData: string }>({
  dataType: () => 'geometry(MultiLineString,4326)',
})

const KINDS = MapAreaKind.options.map((k) => `'${k}'`).join(', ')

export const mapAreas = pgTable(
  'map_areas',
  {
    /** GSO code: two digits for a province, five for its units. */
    code: text('code').primaryKey(),
    kind: text('kind').notNull(),
    provinceId: text('province_id').notNull(),
    /** Official name without its kind; '' for a province (its name is a message key). */
    name: text('name').notNull(),
    /** Which data the row was built from: `osm-<md5>-f<format>` or `names-f<format>`. */
    version: text('version').notNull(),
    outline: multiPolygon('outline'),
    /** The neighbours' own borders, simplified more. */
    around: multiLine('around'),
    neighbours: text('neighbours')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The part to frame: without far islands, so not the outline's own box. */
    minLat: doublePrecision('min_lat'),
    minLng: doublePrecision('min_lng'),
    maxLat: doublePrecision('max_lat'),
    maxLng: doublePrecision('max_lng'),
    /** The small drawing (contract AreaMark). */
    mark: jsonb('mark'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('map_areas_province_idx').on(t.provinceId, t.kind),
    // Which unit a pitch stands in.
    index('map_areas_outline_gix').using('gist', t.outline),
    check(
      'map_areas_code_ck',
      sql.raw(
        `coalesce((kind = 'province' and code ~ '^[0-9]{2}$' and name = '') or (kind <> 'province' and code ~ '^[0-9]{5}$' and length(name) between 1 and 200), false)`,
      ),
    ),
    check('map_areas_kind_ck', sql.raw(`kind in (${KINDS})`)),
    check('map_areas_province_ck', sql.raw(`province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'`)),
    // An outline comes with its frame and its drawing, or none of them is there.
    check(
      'map_areas_outline_ck',
      sql`num_nulls(${t.outline}, ${t.minLat}, ${t.minLng}, ${t.maxLat}, ${t.maxLng}, ${t.mark}) in (0, 6)`,
    ),
  ],
)

export const AREA_TABLES = ['map_areas'] as const
