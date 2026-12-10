import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import type { Database } from '../../src/db/client'
import { migratePglite } from '../../src/db/migrate'
import { pgliteExtensions } from '../../src/db/pglite'
import * as schema from '../../src/db/schema'
import { venues } from '../../src/db/venue-schema'
import type { ClubContext } from '../../src/domain/context'
import { createPgTestDb } from './real-pg'

/**
 * Integration tests run on PGlite: real Postgres (WASM) in-process, with the
 * real migrations and RLS policies. The connection user is a superuser, so it
 * plays "migration owner"; repositories switch to scm_app per transaction.
 *
 * With TEST_DATABASE_URL set (CI job `integration-postgis`), each call gets a fresh database
 * on that server instead, cloned from a migrated template (helpers/real-pg.ts).
 */
export async function createTestDb(): Promise<PgliteTestDb> {
  const pgUrl = process.env.TEST_DATABASE_URL
  if (pgUrl) return (await createPgTestDb(pgUrl)) as unknown as PgliteTestDb
  const client = new PGlite({ extensions: await pgliteExtensions() })
  await client.exec(`set search_path to "$user", public, ${TEST_EXTENSIONS_SCHEMA}`)
  const raw = drizzle(client, { schema })
  // The production path: bootstrap (roles, PostGIS and pg_trgm in their own schema, like
  // Supabase), migrations, bootstrap again (ADR 0034).
  await migratePglite(raw as unknown as Database, { extensionsSchema: TEST_EXTENSIONS_SCHEMA })
  const db = raw as unknown as Database
  return { db, raw, client, close: () => client.close() }
}

/** Extensions schema of test databases: `extensions` (Supabase layout) unless overridden. */
export const TEST_EXTENSIONS_SCHEMA = process.env.TEST_EXTENSIONS_SCHEMA || 'extensions'

type PgliteTestDb = {
  db: Database
  raw: ReturnType<typeof drizzle<typeof schema>>
  client: PGlite
  close: () => Promise<void>
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>

/** Superuser insert helpers for seeding (bypass RLS on purpose). */
let phoneSeq = 0

/** A distinct, well-formed VN mobile number (MobiFone 090 range) for seeded users. */
export function nextTestPhone(): string {
  phoneSeq += 1
  return `+8490${String(phoneSeq).padStart(7, '0')}`
}

/**
 * A user with a verified phone number by default (committing to a deposit needs one,
 * ADR 0041); `{ verifiedPhone: false }` for one without.
 */
export async function seedUser(t: TestDb, name: string, opts: { verifiedPhone?: boolean } = {}) {
  const verified = opts.verifiedPhone ?? true
  const [u] = await t.raw
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`,
      clerkId: `clerk_${name}`,
      ...(verified ? { phoneNumber: nextTestPhone(), phoneVerifiedAt: new Date(0) } : {}),
    })
    .returning({ id: schema.users.id })
  return u!.id
}

export async function seedClub(
  t: TestDb,
  name: string,
  adminId: string,
  sport: 'football' | 'futsal' = 'football',
) {
  const [c] = await t.raw
    .insert(schema.clubs)
    .values({
      name,
      sport,
      inviteCode: `INV${name.replace(/\W/g, '').toUpperCase()}`,
      createdBy: adminId,
    })
    .returning({ id: schema.clubs.id })
  await t.raw
    .insert(schema.clubMembers)
    .values({ clubId: c!.id, userId: adminId, role: 'admin', status: 'active' })
  return c!.id
}

/** A bare directory venue with a fixed id (no observations yet). */
export async function seedVenue(t: TestDb, id: string, name = 'Seeded Pitch') {
  await t.raw
    .insert(venues)
    .values({ id, slug: `seeded-${id.slice(0, 8)}`, displayName: name })
    .onConflictDoNothing()
  return id
}

export async function seedMember(
  t: TestDb,
  clubId: string,
  userId: string,
  status: 'active' | 'pending_approval' | 'leaving' | 'inactive' = 'active',
) {
  await t.raw.insert(schema.clubMembers).values({ clubId, userId, role: 'member', status })
}

export const ctxOf = (
  clubId: string,
  userId: string,
  role: 'admin' | 'member' = 'member',
): ClubContext => ({
  clubId,
  userId,
  role,
})

/** Counts rows of a table for a club as superuser (ground truth, ignores RLS). */
export async function countRows(t: TestDb, table: string, clubId: string) {
  const r = await t.raw.execute(
    sql.raw(`select count(*)::int as n from ${table} where club_id = '${clubId}'`),
  )
  return (r.rows[0] as { n: number }).n
}

/** First row of a raw execute() result (PGlite returns { rows }). */
export function firstRow<T>(result: unknown): T {
  return (result as { rows: T[] }).rows[0] as T
}
