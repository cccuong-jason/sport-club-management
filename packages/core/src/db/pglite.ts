import type { Database } from './client'
import * as schema from './schema'

/**
 * Embedded Postgres (PGlite) for e2e runs and local demos without Docker:
 * DATABASE_URL=pglite:///abs/path/to/dir (or pglite://memory). Node-only.
 */
export async function createPgliteDatabase(url: string): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const path = url.replace(/^pglite:\/\//, '')
  if (path === 'memory' || path === '') {
    return drizzle(new PGlite(), { schema }) as unknown as Database
  }
  const { mkdir } = await import('node:fs/promises')
  await mkdir(path, { recursive: true })
  const client = new PGlite(path)
  return drizzle(client, { schema }) as unknown as Database
}
