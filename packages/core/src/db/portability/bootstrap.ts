import {
  DB_EXTENSIONS,
  DB_ROLES,
  DEFAULT_EXTENSIONS_SCHEMA,
  isPlainIdentifier,
  SUPABASE_API_ROLES,
  type DbRole,
} from './roles'

/*
 * One idempotent bootstrap for roles, extensions and grants (ADR 0034). It runs as the login
 * that owns the schema (Supabase: `postgres`, which has CREATEROLE but is not a superuser;
 * plain Postgres: the database owner or a superuser) and only does what such a login may do:
 *
 * 1. the extensions schema (`extensions` by default) and PostGIS + pg_trgm in it, unless
 *    they already exist (in any schema: an existing layout is kept, never moved);
 * 2. every `scm_*` role, NOLOGIN;
 * 3. membership of each login in the roles its services switch to. On Postgres 16+ the
 *    creator of a role only gets ADMIN on it, so without this grant `SET ROLE` fails;
 * 4. USAGE on the extensions schema for every `scm_*` role (they call PostGIS functions);
 * 5. the login's search_path, so unqualified PostGIS and pg_trgm names resolve on every
 *    connection, pooled or not (a role setting applies at login);
 * 6. on Supabase, the Data API roles lose every privilege on our schema, now and by default.
 *
 * `runMigrations` runs it before and after the migrations. `pnpm db:bootstrap` runs it alone,
 * e.g. to grant roles to separate service logins.
 */

export type LoginGrant = { login: string; roles: readonly DbRole[] }

export type BootstrapOptions = {
  /** Where to create missing extensions: `extensions` (default, Supabase layout) or `public`. */
  extensionsSchema?: string
  /** Logins and the roles each may switch to. */
  logins: readonly LoginGrant[]
  /** Create missing extensions (default true). Off when an operator manages them. */
  createExtensions?: boolean
}

export class BootstrapError extends Error {
  constructor(
    readonly code: 'invalid_identifier' | 'unknown_role' | 'bootstrap_failed',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'BootstrapError'
  }
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`

function assertIdent(kind: string, name: string) {
  if (!isPlainIdentifier(name)) throw new BootstrapError('invalid_identifier', `${kind} ${name}`)
}

/** The bootstrap as SQL statements, in order. Pure; each statement is idempotent. */
export function bootstrapStatements(opts: BootstrapOptions): string[] {
  const schema = opts.extensionsSchema ?? DEFAULT_EXTENSIONS_SCHEMA
  assertIdent('schema', schema)
  for (const g of opts.logins) {
    assertIdent('login', g.login)
    for (const r of g.roles) {
      if (!(DB_ROLES as readonly string[]).includes(r)) {
        throw new BootstrapError('unknown_role', r)
      }
    }
  }
  const out: string[] = []

  if (opts.createExtensions ?? true) {
    if (schema !== 'public') out.push(`CREATE SCHEMA IF NOT EXISTS ${schema}`)
    for (const ext of DB_EXTENSIONS) {
      out.push(
        `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = ${lit(ext)}) THEN
    CREATE EXTENSION ${ext} WITH SCHEMA ${schema};
  END IF;
END $$`,
      )
    }
  }

  for (const role of DB_ROLES) {
    out.push(
      `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${lit(role)}) THEN
    CREATE ROLE ${role} NOLOGIN;
  END IF;
END $$`,
    )
  }

  for (const { login, roles } of opts.logins) {
    for (const role of roles) {
      // Superusers may SET ROLE to anything; pg_has_role(..., 'SET') exists from 16 on.
      out.push(
        `DO $$ BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = ${lit(login)}) THEN RETURN; END IF;
  IF current_setting('server_version_num')::int >= 160000 THEN
    IF NOT pg_has_role(${lit(login)}, ${lit(role)}, 'SET') THEN GRANT ${role} TO ${login}; END IF;
  ELSIF NOT pg_has_role(${lit(login)}, ${lit(role)}, 'MEMBER') THEN
    GRANT ${role} TO ${login};
  END IF;
END $$`,
      )
    }
  }

  // The roles resolve PostGIS names in the schema the extension really lives in.
  out.push(
    `DO $$ DECLARE s text; r text; BEGIN
  FOR s IN SELECT DISTINCT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
           WHERE e.extname IN (${DB_EXTENSIONS.map(lit).join(', ')}) AND n.nspname <> 'public' LOOP
    FOREACH r IN ARRAY ARRAY[${DB_ROLES.map(lit).join(', ')}] LOOP
      IF NOT has_schema_privilege(r, s, 'USAGE') THEN
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', s, r);
        -- GRANT without a grant option only warns; fail loudly instead.
        IF NOT has_schema_privilege(r, s, 'USAGE') THEN
          RAISE EXCEPTION 'cannot grant USAGE on schema % to %: the login needs USAGE WITH GRANT OPTION on it', s, r;
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$`,
  )

  for (const { login } of opts.logins) {
    out.push(
      `DO $$ BEGIN
  EXECUTE format('ALTER ROLE %I SET search_path TO %s', ${lit(login)}, ${searchPathExpression(schema)});
END $$`,
    )
  }

  out.push(
    `DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY[${SUPABASE_API_ROLES.map(lit).join(', ')}] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$`,
  )
  return out
}

/**
 * SQL text expression for the search_path: `"$user", public`, the configured extensions
 * schema, and every schema where one of our extensions really lives (an existing layout
 * such as `gis` keeps working without a move).
 */
export function searchPathExpression(schema: string): string {
  assertIdent('schema', schema)
  return `(SELECT string_agg(x, ', ' ORDER BY o) FROM (
    SELECT DISTINCT ON (x) x, o FROM (
      SELECT '"$user"' AS x, 0 AS o UNION ALL SELECT 'public', 1
      UNION ALL SELECT quote_ident(${lit(schema)}), 2
      UNION ALL SELECT quote_ident(n.nspname), 3 FROM pg_extension e
        JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname IN (${DB_EXTENSIONS.map(lit).join(', ')})
    ) a ORDER BY x, o
  ) b)`
}

/** Runs SQL text and returns rows. Implemented over postgres.js, PGlite or a test fake. */
export type SqlRunner = (sql: string) => Promise<Record<string, unknown>[]>

/** Runs the bootstrap statement by statement; a failure names the step, never a secret. */
export async function runBootstrap(run: SqlRunner, opts: BootstrapOptions): Promise<number> {
  const statements = bootstrapStatements(opts)
  for (const [i, s] of statements.entries()) {
    try {
      await run(s)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new BootstrapError('bootstrap_failed', `step ${i + 1}: ${msg}`)
    }
  }
  return statements.length
}

/** The connected login (current_user), checked to be a plain identifier. */
export async function currentLogin(run: SqlRunner): Promise<string> {
  const [row] = await run('select current_user as login')
  const login = String(row?.login ?? '')
  assertIdent('login', login)
  return login
}
