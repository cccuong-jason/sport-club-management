import type { PGlite } from '@electric-sql/pglite'
import type { Database } from './client'
import { DEFAULT_EXTENSIONS_SCHEMA } from './portability/roles'
import * as schema from './schema'

/**
 * Embedded Postgres (PGlite) for e2e runs and local demos without Docker:
 * DATABASE_URL=pglite:///abs/path/to/dir (or pglite://memory). Node-only.
 */
export async function createPgliteDatabase(url: string): Promise<Database> {
  return (await openPglite(url)).db
}

/**
 * Like createPgliteDatabase, but also returns the PGlite client, for tools that
 * talk to it directly on the same single connection (the worker's job queue).
 */
export async function openPglite(url: string): Promise<{ db: Database; client: PGlite }> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const extensions = await pgliteExtensions()
  const path = url.replace(/^pglite:\/\//, '')
  let client: PGlite
  if (path === 'memory' || path === '') {
    client = new PGlite({ extensions })
  } else {
    const { mkdir } = await import('node:fs/promises')
    await mkdir(path, { recursive: true })
    client = new PGlite(path, { extensions })
  }
  // Supabase layout (ADR 0034): extensions may live in their own schema; the bootstrap in
  // migratePglite creates them there. A schema missing from search_path is ignored.
  await client.exec(`set search_path to "$user", public, ${DEFAULT_EXTENSIONS_SCHEMA}`)
  return { db: drizzle(client, { schema }) as unknown as Database, client }
}

/**
 * Extensions the migrations create: PostGIS for venues (0004_venue_extensions) and
 * pg_trgm for venue name search (0014_discovery_extensions).
 */
export async function pgliteExtensions() {
  const { postgis } = await import('@electric-sql/pglite-postgis')
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
  return { postgis, pg_trgm }
}
