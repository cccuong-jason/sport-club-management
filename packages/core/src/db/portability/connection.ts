/*
 * What kind of connection a DATABASE_URL gives (ADR 0034).
 *
 * - `direct`: a server session of our own (plain Postgres, Supabase `db.<ref>.supabase.co:5432`).
 * - `session`: a pooler in session mode (Supabase `*.pooler.supabase.com:5432`): one server
 *   session per client connection, so session state and prepared statements work.
 * - `transaction`: a pooler in transaction mode (Supabase `:6543`, PgBouncer convention):
 *   consecutive transactions may run on different server sessions. Only per-transaction state
 *   is safe (SET LOCAL, set_config(..., true), pg_advisory_xact_lock) and prepared statements
 *   must be off.
 * - `embedded`: PGlite (one in-process session).
 *
 * The worker (pg-boss runs its own pool, schema migrations and maintenance, which are not
 * supported behind a transaction pooler) and the migration, export and import tools need
 * session semantics. The web app and the API keep all state inside transactions (a test scans
 * the code for session-level state) and may use transaction mode.
 */

export type PoolMode = 'direct' | 'session' | 'transaction' | 'embedded'
export type DbProvider = 'supabase' | 'generic' | 'pglite'

export type ConnectionInfo = {
  provider: DbProvider
  mode: PoolMode
  host: string | null
  port: number | null
  /** How the mode was decided, for logs (never contains the URL or a secret). */
  reason: 'pglite' | 'override' | 'pgbouncer_param' | 'supabase_pooler' | 'supabase_direct' | 'port'
}

export type SessionPurpose = 'worker' | 'migrate' | 'export' | 'import' | 'bootstrap'

export class DatabaseConfigError extends Error {
  constructor(
    readonly code: 'database_url_invalid' | 'pool_mode_invalid' | 'session_connection_required',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'DatabaseConfigError'
  }
}

export const POOL_MODE_OVERRIDES = ['direct', 'session', 'transaction'] as const

/** Supabase's shared pooler (Supavisor): 5432 session mode, 6543 transaction mode only. */
const SUPABASE_POOLER = /\.pooler\.supabase\.com$/i
/** Supabase's direct host (and its dedicated PgBouncer on 6543). */
const SUPABASE_DIRECT = /^db\.[a-z0-9]+\.supabase\.co$/i
export const TRANSACTION_POOLER_PORT = 6543

/**
 * Classifies a database URL. `override` is DATABASE_POOL_MODE: it wins over the URL, for
 * poolers this function cannot recognize. The URL and its password never reach an error.
 */
export function classifyDatabaseUrl(url: string, override?: string | null): ConnectionInfo {
  if (url.startsWith('pglite:')) {
    return { provider: 'pglite', mode: 'embedded', host: null, port: null, reason: 'pglite' }
  }
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new DatabaseConfigError('database_url_invalid', 'not a URL')
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') {
    throw new DatabaseConfigError('database_url_invalid', 'expected postgres:// or postgresql://')
  }
  const host = u.hostname.toLowerCase()
  const port = u.port ? Number(u.port) : 5432
  const provider: DbProvider =
    SUPABASE_POOLER.test(host) || SUPABASE_DIRECT.test(host) ? 'supabase' : 'generic'
  const base = { provider, host, port }

  if (override !== undefined && override !== null && override !== '') {
    if (!(POOL_MODE_OVERRIDES as readonly string[]).includes(override)) {
      throw new DatabaseConfigError('pool_mode_invalid', 'DATABASE_POOL_MODE')
    }
    return { ...base, mode: override as PoolMode, reason: 'override' }
  }
  if (u.searchParams.get('pgbouncer') === 'true') {
    return { ...base, mode: 'transaction', reason: 'pgbouncer_param' }
  }
  if (SUPABASE_POOLER.test(host)) {
    const mode = port === TRANSACTION_POOLER_PORT ? 'transaction' : 'session'
    return { ...base, mode, reason: 'supabase_pooler' }
  }
  if (SUPABASE_DIRECT.test(host) && port !== TRANSACTION_POOLER_PORT) {
    return { ...base, mode: 'direct', reason: 'supabase_direct' }
  }
  return {
    ...base,
    mode: port === TRANSACTION_POOLER_PORT ? 'transaction' : 'direct',
    reason: 'port',
  }
}

/** Refuses a transaction-mode connection for work that needs a session of its own. */
export function assertSessionConnection(info: ConnectionInfo, purpose: SessionPurpose): void {
  if (info.mode === 'transaction') {
    throw new DatabaseConfigError(
      'session_connection_required',
      `${purpose} needs a direct or session-mode connection (Supabase: port 5432), not a transaction pooler`,
    )
  }
}

/** postgres.js options that depend on the mode: no prepared statements behind a transaction pooler. */
export function driverOptions(info: ConnectionInfo): { prepare: boolean } {
  return { prepare: info.mode !== 'transaction' }
}

/** A loggable description: provider, mode and why, never the URL. */
export function describeConnection(info: ConnectionInfo): Record<string, string | number | null> {
  return { provider: info.provider, mode: info.mode, reason: info.reason, port: info.port }
}
