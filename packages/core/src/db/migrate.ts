import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import type { Database } from './client'

/** Node-only (scripts, tests, the migrate container). Not part of the main entry. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url))

export async function runMigrations(url: string) {
  const client = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER })
  } finally {
    await client.end()
  }
}

/** Applies migrations to a PGlite-backed Database (e2e seeding, demos). */
export async function migratePglite(db: Database) {
  const { migrate: migrateLite } = await import('drizzle-orm/pglite/migrator')
  await migrateLite(db as unknown as Parameters<typeof migrateLite>[0], {
    migrationsFolder: MIGRATIONS_FOLDER,
  })
}
