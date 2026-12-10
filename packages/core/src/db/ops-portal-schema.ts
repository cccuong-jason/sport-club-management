import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { users } from './schema'
import { uuidv7 } from './uuidv7'

/*
 * Ops portal, staff roles and the config store (ADR 0044). Global data: no club_id. Keys are
 * UUIDv7, kinds text with a CHECK, times timestamptz in UTC. Role scm_ops_portal (web and api)
 * writes them; grants and RLS policies are in drizzle/0044_ops_portal_rls.sql.
 *
 *   staff_members       who may use the portal, with one role (viewer < operator < admin).
 *                       Granted and revoked only by the `staff` CLI.
 *   ops_audit_log       append-only: every write from the portal or the ops routes, with the
 *                       actor and the state before and after.
 *   config_versions     append-only: per config module, numbered override documents. The
 *                       effective value is the defaults merged with the latest version.
 *   crawl_run_requests  commands to the worker: "start these sources for this area". The worker
 *                       (scm_crawler) claims pending rows and records each source's run.
 *   crawl_areas         projection of the crawler's areas.json (ids and names), copied by the
 *                       worker at start so the portal can list them without the crawler.
 *   ops_service_env     per service, whether each known secret is set (booleans, never values).
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })

export const STAFF_ROLES = ['viewer', 'operator', 'admin'] as const
export const CONFIG_VERSION_KINDS = ['publish', 'rollback'] as const
export const RUN_REQUEST_STATUSES = ['pending', 'started', 'failed', 'cancelled'] as const
export const ENV_SERVICES = ['web', 'api', 'worker'] as const

export const staffMembers = pgTable(
  'staff_members',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    /** `cli:<os user>` for the CLI. */
    grantedBy: text('granted_by').notNull(),
    grantedAt: tstz('granted_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('staff_members_role_ck', sql`${t.role} in ('viewer', 'operator', 'admin')`),
    check('staff_members_granted_by_ck', sql`char_length(${t.grantedBy}) between 1 and 200`),
  ],
)

export const opsAuditLog = pgTable(
  'ops_audit_log',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** `staff:<userId>`, `token:<operatorId>` or `cli:<name>`. */
    actor: text('actor').notNull(),
    /** snake_case action code, e.g. `crawl_source_disabled`. */
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    at: tstz('at').notNull().defaultNow(),
  },
  (t) => [
    // A target's trail on its detail screen (newest first by id).
    index('ops_audit_log_target_idx').on(t.targetType, t.targetId, t.id),
    check('ops_audit_log_actor_ck', sql`${t.actor} ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$'`),
    check('ops_audit_log_action_ck', sql`${t.action} ~ '^[a-z][a-z0-9_]{1,63}$'`),
    check('ops_audit_log_target_type_ck', sql`${t.targetType} ~ '^[a-z][a-z0-9_]{1,40}$'`),
    check('ops_audit_log_target_id_ck', sql`char_length(${t.targetId}) between 1 and 300`),
  ],
)

export const configVersions = pgTable(
  'config_versions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    module: text('module').notNull(),
    version: integer('version').notNull(),
    /** Leaves that differ from the code's defaults (a JSON object). */
    overrides: jsonb('overrides').$type<Record<string, unknown>>().notNull(),
    kind: text('kind').notNull(),
    /** The version whose overrides a rollback restored (0: the defaults); set iff kind = rollback. */
    rollbackOf: integer('rollback_of'),
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // Also the lookup of a module's latest version (module, version desc).
    uniqueIndex('config_versions_module_version_key').on(t.module, t.version),
    check('config_versions_module_ck', sql`${t.module} ~ '^[a-z][a-z0-9_]{1,40}$'`),
    check('config_versions_version_ck', sql`${t.version} >= 1`),
    check('config_versions_kind_ck', sql`${t.kind} in ('publish', 'rollback')`),
    check(
      'config_versions_rollback_ck',
      sql`(${t.kind} = 'rollback') = (${t.rollbackOf} is not null) and coalesce(${t.rollbackOf} between 0 and ${t.version} - 1, true)`,
    ),
    check('config_versions_overrides_ck', sql`jsonb_typeof(${t.overrides}) = 'object'`),
    check('config_versions_note_ck', sql`char_length(${t.note}) <= 500`),
    check(
      'config_versions_created_by_ck',
      sql`${t.createdBy} ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$'`,
    ),
  ],
)

export const crawlRunRequests = pgTable(
  'crawl_run_requests',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    areaId: text('area_id').notNull(),
    sourceIds: text('source_ids').array().notNull(),
    dryRun: boolean('dry_run').notNull(),
    force: boolean('force').notNull().default(false),
    maxPages: integer('max_pages'),
    status: text('status').notNull().default('pending'),
    /** Per source: `{ runId }` or `{ error: code }`, once the worker started it. */
    results: jsonb('results').$type<Record<string, unknown>>().notNull().default({}),
    requestedBy: text('requested_by').notNull(),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    claimedAt: tstz('claimed_at'),
    finishedAt: tstz('finished_at'),
  },
  (t) => [
    // The worker's claim: oldest pending first.
    index('crawl_run_requests_pending_idx')
      .on(t.requestedAt)
      .where(sql`${t.status} = 'pending'`),
    check(
      'crawl_run_requests_status_ck',
      sql`${t.status} in ('pending', 'started', 'failed', 'cancelled')`,
    ),
    check('crawl_run_requests_area_ck', sql`${t.areaId} ~ '^[a-z0-9][a-z0-9-]{0,60}$'`),
    check(
      'crawl_run_requests_sources_ck',
      sql`cardinality(${t.sourceIds}) between 1 and 20 and array_position(${t.sourceIds}, null) is null`,
    ),
    check(
      'crawl_run_requests_max_pages_ck',
      sql`${t.maxPages} is null or ${t.maxPages} between 1 and 100000`,
    ),
    check(
      'crawl_run_requests_finished_ck',
      sql`(${t.status} = 'pending') = (${t.finishedAt} is null)`,
    ),
    check('crawl_run_requests_results_ck', sql`jsonb_typeof(${t.results}) = 'object'`),
    check(
      'crawl_run_requests_by_ck',
      sql`${t.requestedBy} ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$'`,
    ),
  ],
)

export const crawlAreas = pgTable(
  'crawl_areas',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    nameEn: text('name_en'),
    kind: text('kind').notNull(),
    provinceId: text('province_id'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('crawl_areas_id_ck', sql`${t.id} ~ '^[a-z0-9][a-z0-9-]{0,60}$'`),
    check('crawl_areas_name_ck', sql`char_length(${t.name}) between 1 and 200`),
    check('crawl_areas_kind_ck', sql`${t.kind} ~ '^[a-z][a-z_]{1,30}$'`),
  ],
)

export const opsServiceEnv = pgTable(
  'ops_service_env',
  {
    service: text('service').notNull(),
    name: text('name').notNull(),
    isSet: boolean('is_set').notNull(),
    reportedAt: tstz('reported_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'ops_service_env_pk', columns: [t.service, t.name] }),
    check('ops_service_env_service_ck', sql`${t.service} in ('web', 'api', 'worker')`),
    check('ops_service_env_name_ck', sql`${t.name} ~ '^[A-Z][A-Z0-9_]{1,63}$'`),
  ],
)

export const OPS_PORTAL_TABLES = [
  'staff_members',
  'ops_audit_log',
  'config_versions',
  'crawl_run_requests',
  'crawl_areas',
  'ops_service_env',
] as const
