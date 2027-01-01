/**
 * Schema drift: every migration from zero on a fresh PGlite must produce
 * exactly the tables Drizzle declares, with the same columns, types,
 * nullability, enums, keys, foreign keys, CHECK constraints and indexes.
 *
 * drizzle-kit's pushSchema cannot do this here (0.31 drops query parameters
 * during introspection), so the comparison reads pg_catalog directly.
 * Objects that only custom migrations create (RLS policies, triggers, grants)
 * are covered by the RLS and isolation suites instead.
 */
import { getTableName, is } from 'drizzle-orm'
import { getTableConfig, PgTable, type PgEnum } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as crawlRegistrySchema from '../src/db/crawl-registry-schema'
import * as crawlCoverageSchema from '../src/db/crawl-coverage-schema'
import * as venueResolutionSchema from '../src/db/venue-resolution-schema'
import * as playerCardSchema from '../src/db/player-card-schema'
import * as playerPreferencesSchema from '../src/db/player-preferences-schema'
import * as playerSportsSchema from '../src/db/player-sports-schema'
import * as playerStrengthsSchema from '../src/db/player-strengths-schema'
import * as venueClosureSchema from '../src/db/venue-closure-schema'
import * as resultDisputeSchema from '../src/db/result-dispute-schema'
import * as phoneVerificationSchema from '../src/db/phone-verification-schema'
import * as seoSchema from '../src/db/seo-schema'
import * as opsPortalSchema from '../src/db/ops-portal-schema'
import * as crawlVerificationSchema from '../src/db/crawl-verification-schema'
import * as gamesSchema from '../src/db/games-schema'
import * as areasSchema from '../src/db/areas-schema'
import * as externalGamesSchema from '../src/db/external-games-schema'
import * as crawlerSchema from '../src/db/crawler-schema'
import * as inquiryAgentSchema from '../src/db/inquiry-agent-schema'
import * as socialSchema from '../src/db/social-schema'
import * as coreSchema from '../src/db/schema'
import * as discoverySchema from '../src/db/schema-discovery'
import * as matchesSchema from '../src/db/schema-matches'
import * as notificationSchema from '../src/db/notification-schema'
import * as opsSchema from '../src/db/schema-ops'
import * as outboxSchema from '../src/db/outbox-schema'
import * as settlementSchema from '../src/db/schema-settlement'
import * as smsSchema from '../src/db/sms-schema'
import * as storageSchema from '../src/db/storage-schema'
import * as venueSchema from '../src/db/venue-schema'
import * as verificationSchema from '../src/db/venue-verification-schema'
import { createTestDb, type TestDb } from './helpers/db'

const modules = [
  coreSchema,
  venueSchema,
  crawlerSchema,
  matchesSchema,
  settlementSchema,
  discoverySchema,
  verificationSchema,
  outboxSchema,
  notificationSchema,
  smsSchema,
  opsSchema,
  inquiryAgentSchema,
  socialSchema,
  storageSchema,
  crawlRegistrySchema,
  crawlCoverageSchema,
  venueResolutionSchema,
  playerCardSchema,
  playerPreferencesSchema,
  playerSportsSchema,
  playerStrengthsSchema,
  venueClosureSchema,
  resultDisputeSchema,
  phoneVerificationSchema,
  seoSchema,
  opsPortalSchema,
  crawlVerificationSchema,
  gamesSchema,
  areasSchema,
  externalGamesSchema,
]
const exported = modules.flatMap((mod) => Object.values(mod) as unknown[])
const tables = [...new Set(exported.filter((x): x is PgTable => is(x, PgTable)))]
const enums = [
  ...new Map(
    exported
      .filter((x): x is PgEnum<[string, ...string[]]> => typeof x === 'function' && 'enumName' in x)
      .map((e) => [e.enumName, e]),
  ).values(),
]

/** Tables that exist on purpose without a Drizzle declaration (extensions, the migration log). */
const NOT_DRIZZLE = new Set(['spatial_ref_sys'])

/**
 * Indexes that only a custom migration creates, by table: expression indexes another domain
 * adds to a table it does not own (the owner's schema file stays untouched). Each must exist.
 */
const CUSTOM_INDEXES: Record<string, string[]> = {
  // Discovery (ADR 0027, migration 0016): partial GiST on the pitch point of open public posts.
  match_posts: ['match_posts_discovery_geo'],
  // Crawl retention (ADR 0034, migration 0030): indexes for the crawl_retention job's queries.
  crawl_snapshots: [
    'crawl_snapshots_sha_hash',
    'crawl_snapshots_last_seen_idx',
    'crawl_snapshots_related_gin',
  ],
  crawl_job_keys: ['crawl_job_keys_completed_brin'],
  // Games (ADR 0053, migration 0057): partial GiST on the venue point of open public games.
  games: ['games_discovery_geo'],
}

/** drizzle's SQL type spelling -> Postgres format_type spelling. */
function normalizeType(t: string): string {
  return t
    .replace(/^timestamp(\(\d+\))? with time zone$/, 'timestamp$1 with time zone')
    .replace(/^varchar/, 'character varying')
    .replace(/^"?(\w+)"?$/, '$1')
    .replace(/^serial$/, 'integer')
    .replace(/^bigserial$/, 'bigint')
    .replace(/^geometry\((\w+), ?4326\)$/i, (_m, g: string) => `geometry(${g},4326)`)
    .replace(/^geography\((\w+), ?4326\)$/i, (_m, g: string) => `geography(${g},4326)`)
}

let t: TestDb
type Row = Record<string, unknown>
const q = async <R extends Row>(text: string) => (await t.client.query<R>(text)).rows

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

describe('migrations from zero match the Drizzle schema', () => {
  test('the same set of tables', async () => {
    const db = await q<{ name: string }>(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p')`,
    )
    const inDb = db.map((r) => r.name).filter((n) => !NOT_DRIZZLE.has(n))
    expect(inDb.sort()).toEqual(tables.map((x) => getTableName(x)).sort())
  })

  test('the same enums with the same values in order', async () => {
    const db = await q<{ name: string; labels: string[] }>(
      `select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as labels
       from pg_type t join pg_enum e on e.enumtypid = t.oid
       join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'
       group by t.typname`,
    )
    const fromDb = Object.fromEntries(db.map((r) => [r.name, r.labels]))
    const fromDrizzle = Object.fromEntries(enums.map((e) => [e.enumName, [...e.enumValues]]))
    expect(fromDb).toEqual(fromDrizzle)
  })

  describe.each(tables.map((x) => [getTableName(x), x] as const))('%s', (name, table) => {
    const cfg = getTableConfig(table)

    test('columns: names, types, nullability, defaults present', async () => {
      const db = await q<{ name: string; type: string; notnull: boolean; hasdefault: boolean }>(
        `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
                a.attnotnull as notnull, a.atthasdef as hasdefault
         from pg_attribute a where a.attrelid = 'public.${name}'::regclass
           and a.attnum > 0 and not a.attisdropped order by a.attname`,
      )
      const expected = cfg.columns
        .map((c) => ({
          name: c.name,
          type: normalizeType(c.getSQLType()),
          notnull: c.notNull || c.primary,
          // Only SQL-side defaults reach the database; $defaultFn runs in the app.
          hasdefault: c.default !== undefined && c.defaultFn === undefined,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      expect(db.map((r) => ({ ...r, type: normalizeType(r.type) }))).toEqual(expected)
    })

    test('constraints: primary key, uniques, foreign keys, checks by name', async () => {
      const db = await q<{ name: string; type: string }>(
        `select conname as name, contype as type from pg_constraint
         where conrelid = 'public.${name}'::regclass and contype in ('p', 'u', 'f', 'c')`,
      )
      const byType = (type: string) =>
        db
          .filter((r) => r.type === type)
          .map((r) => r.name)
          .sort()
      expect(byType('c'), 'checks').toEqual(cfg.checks.map((c) => c.name).sort())
      expect(byType('f'), 'foreign keys').toEqual(cfg.foreignKeys.map((f) => f.getName()).sort())
      const uniques = [
        ...cfg.uniqueConstraints.map((u) => u.getName()),
        ...cfg.columns
          .filter((c) => c.isUnique)
          .map((c) => c.uniqueName ?? `${name}_${c.name}_unique`),
      ]
      expect(byType('u'), 'uniques').toEqual(uniques.sort())
      const pk = byType('p')
      const hasPk = cfg.primaryKeys.length > 0 || cfg.columns.some((c) => c.primary)
      expect(pk.length, 'primary key').toBe(hasPk ? 1 : 0)
      if (cfg.primaryKeys[0]) expect(pk[0]).toBe(cfg.primaryKeys[0].getName())
    })

    test('indexes by name, uniqueness and partial predicate', async () => {
      const db = await q<{ name: string; isunique: boolean; partial: boolean }>(
        `select ic.relname as name, i.indisunique as isunique, i.indpred is not null as partial
         from pg_index i join pg_class ic on ic.oid = i.indexrelid
         where i.indrelid = 'public.${name}'::regclass
           and not i.indisprimary
           and not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid and k.contype in ('u', 'p'))
         order by ic.relname`,
      )
      const expected = cfg.indexes
        .map((i) => ({
          name: i.config.name!,
          isunique: i.config.unique,
          partial: i.config.where !== undefined,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const custom = CUSTOM_INDEXES[name] ?? []
      expect(db.map((i) => i.name)).toEqual(expect.arrayContaining(custom))
      expect(db.filter((i) => !custom.includes(i.name))).toEqual(expected)
    })
  })
})
