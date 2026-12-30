import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import type { Database } from './client'
import {
  assertSessionConnection,
  classifyDatabaseUrl,
  currentLogin,
  databaseRunner,
  DB_ROLES,
  DEFAULT_EXTENSIONS_SCHEMA,
  postgresRunner,
  runBootstrap,
  searchPathExpression,
  searchPathFor,
  type SqlRunner,
} from './portability'

/** Node-only (scripts, tests, the migrate container). Not part of the main entry. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url))

export type MigrateOptions = {
  /** Where missing extensions go: DB_EXTENSIONS_SCHEMA, default `extensions` (ADR 0034). */
  extensionsSchema?: string
  /** DATABASE_POOL_MODE override for the URL classification. */
  poolMode?: string | null
  /** Tests of a data migration: the migrations up to the one before it. */
  migrationsFolder?: string
}

/** The extensions schema from options, then DB_EXTENSIONS_SCHEMA, then `extensions`. */
export function extensionsSchemaOf(opts: MigrateOptions = {}): string {
  return opts.extensionsSchema || process.env.DB_EXTENSIONS_SCHEMA || DEFAULT_EXTENSIONS_SCHEMA
}

/**
 * Bootstrap (roles, extensions, grants to the connected login), migrations, bootstrap again
 * (grants on what the migrations created). Needs a session connection: the migrations hold
 * an advisory lock and DDL for their whole run.
 */
export async function runMigrations(url: string, opts: MigrateOptions = {}) {
  const info = classifyDatabaseUrl(url, opts.poolMode ?? process.env.DATABASE_POOL_MODE)
  assertSessionConnection(info, 'migrate')
  const schema = extensionsSchemaOf(opts)
  const client = postgres(url, {
    max: 1,
    onnotice: () => {},
    connection: { search_path: searchPathFor(schema) },
  })
  try {
    const run = postgresRunner(client)
    await bootstrapAndUse(run, schema)
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER })
    await bootstrapAndUse(run, schema)
  } finally {
    await client.end()
  }
}

/**
 * Runs the bootstrap for the connected login with every role, then points this session's
 * search_path at the schemas the extensions live in. Session-level SET on purpose: the
 * migration connection is a session of its own (asserted above).
 */
export async function bootstrapAndUse(run: SqlRunner, schema: string) {
  const login = await currentLogin(run)
  await runBootstrap(run, { extensionsSchema: schema, logins: [{ login, roles: DB_ROLES }] })
  const [row] = await run(`select ${searchPathExpression(schema)} as p`)
  await run(`select set_config('search_path', ${quote(String(row!.p))}, false)`)
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`

/** Applies migrations to a PGlite-backed Database (e2e seeding, demos), with the same bootstrap. */
export async function migratePglite(db: Database, opts: MigrateOptions = {}) {
  const { migrate: migrateLite } = await import('drizzle-orm/pglite/migrator')
  const run = databaseRunner(db)
  const schema = extensionsSchemaOf(opts)
  await bootstrapAndUse(run, schema)
  await migrateLite(db as unknown as Parameters<typeof migrateLite>[0], {
    migrationsFolder: opts.migrationsFolder ?? MIGRATIONS_FOLDER,
  })
  await bootstrapAndUse(run, schema)
}
