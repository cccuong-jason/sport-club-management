/*
 * The database roles and extensions the application needs, in one place (ADR 0034).
 *
 * Every `scm_*` role is NOLOGIN: services log in with their own login role (on Supabase the
 * `postgres` user) and switch with `SET LOCAL ROLE` per transaction. The migrations create
 * these roles too (each in a DO block); the bootstrap creates them first so the login gets a
 * usable membership on Postgres 16+, where the creator of a role only receives ADMIN on it,
 * not SET. A test keeps this list equal to the roles the migrations create.
 */

export const DB_ROLES = [
  'scm_app',
  'scm_venue_writer',
  'scm_crawler',
  'scm_match_system',
  'scm_notifier',
  'scm_sms_reporter',
  'scm_scheduler',
  'scm_ops_reader',
  'scm_retention',
  'scm_social_operator',
  'scm_player_stats',
  'scm_phone_verifier',
  'scm_ops_portal',
  'scm_game_system',
  'scm_host_stats',
  'scm_match_counts',
] as const
export type DbRole = (typeof DB_ROLES)[number]

export const SERVICES = ['web', 'api', 'worker'] as const
export type Service = (typeof SERVICES)[number]

/**
 * Which roles each service switches to. A single login for every service (the Supabase
 * default) gets the union; split logins get only their own list.
 */
export const SERVICE_ROLES: Record<Service, readonly DbRole[]> = {
  // The ops portal (ADR 0044) reads and decides through the same functions as the API.
  web: [
    'scm_app',
    'scm_venue_writer',
    'scm_ops_reader',
    'scm_social_operator',
    'scm_ops_portal',
    // Host reliability on match and game reads (ADR 0057).
    'scm_host_stats',
    // Attendance counts of both sides on a match read (ADR 0056).
    'scm_match_counts',
  ],
  api: [
    'scm_app',
    'scm_venue_writer',
    'scm_ops_reader',
    'scm_sms_reporter',
    'scm_notifier',
    'scm_social_operator',
    'scm_player_stats',
    // Operators' dispute queue (ADR 0041) and phone verification codes.
    'scm_match_system',
    'scm_phone_verifier',
    'scm_ops_portal',
    // SePay webhooks for organiser accounts (ADR 0053).
    'scm_game_system',
    'scm_host_stats',
    // Attendance counts of both sides on a match read (ADR 0056).
    'scm_match_counts',
  ],
  worker: [
    'scm_app',
    'scm_venue_writer',
    'scm_crawler',
    'scm_match_system',
    'scm_notifier',
    'scm_scheduler',
    'scm_retention',
    'scm_player_stats',
    // The game sweep (ADR 0053).
    'scm_game_system',
  ],
}

/** Extensions the migrations use: geography (venues) and trigram search (discovery). */
export const DB_EXTENSIONS = ['postgis', 'pg_trgm'] as const
export type DbExtension = (typeof DB_EXTENSIONS)[number]

/** Supabase's own schema for extensions; plain Postgres may use it too (recommended) or `public`. */
export const DEFAULT_EXTENSIONS_SCHEMA = 'extensions'

/**
 * Roles Supabase's Data API (PostgREST) uses. They get default privileges on new tables in
 * `public`; the bootstrap revokes them, because nothing of ours goes through the Data API.
 */
export const SUPABASE_API_ROLES = ['anon', 'authenticated', 'service_role'] as const

/** Schemas the application owns: our tables (public) and the migration journal (drizzle). */
export const APP_SCHEMAS = ['public', 'drizzle'] as const
/** pg-boss keeps its queue in its own schema; it creates and migrates it itself. */
export const QUEUE_SCHEMA = 'pgboss'

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/

/** A plain lower-case identifier (no quoting needed). Login and schema names must be one. */
export function isPlainIdentifier(name: string): boolean {
  return IDENT.test(name)
}

/** Roles a set of services needs, deduplicated, in DB_ROLES order. */
export function rolesFor(services: readonly Service[]): DbRole[] {
  const wanted = new Set(services.flatMap((s) => SERVICE_ROLES[s]))
  return DB_ROLES.filter((r) => wanted.has(r))
}

/** `"$user", public, <schema>` (the schema once, and only when it is not public). */
export function searchPathFor(extensionsSchema: string): string {
  return extensionsSchema === 'public' ? '"$user", public' : `"$user", public, ${extensionsSchema}`
}
