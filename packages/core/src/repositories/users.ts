import { eq, sql } from 'drizzle-orm'
import { withUser, type Database } from '../db/client'
import { AccountDeletedError } from '../account/domain'
import { accountDeletions, users } from '../db/schema'
import { type UserContext } from '../domain/context'
import { IdentityConflictError } from '../domain/identity'
import { vnMobileOrNull } from '@scm/contract'
import { isUniqueViolation } from '../matches/repository/tx'
import { notFound } from './guards'

/** What other members may see about a person. No email, phone or birth date. */
export type PublicProfile = {
  id: string
  name: string
  position: string | null
  photoKey: string | null
}

/** The signed-in user's own profile. */
export type OwnProfile = PublicProfile & {
  email: string
  phoneNumber: string | null
  dateOfBirth: string | null
}

const ownColumns = {
  id: users.id,
  name: users.name,
  position: users.position,
  photoKey: users.photoKey,
  email: users.email,
  phoneNumber: users.phoneNumber,
  dateOfBirth: users.dateOfBirth,
}

/**
 * Finds or creates the user for a Clerk identity. Links a pre-created user
 * (added by an admin by email) on first sign-in. Runs before any club context
 * exists, so it uses the connection role; users is not a club-owned table. The address must be
 * verified at the identity provider: whoever has it gets the row that waits for it.
 *
 * Idempotent and safe under concurrency (ADR 0041): any number of simultaneous first
 * calls for one identity end with one row and the same id. The upsert on email links a
 * row that has no Clerk id yet, or that the same Clerk id linked a moment ago (a racing
 * call); a race on the Clerk id itself (the identity's email changed) re-reads the row.
 */
export async function upsertUserFromIdentity(
  db: Database,
  identity: { clerkId: string; email: string; name: string },
): Promise<{ id: string }> {
  const email = identity.email.trim().toLowerCase()
  const byClerkId = async () => {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.clerkId, identity.clerkId))
    return row
  }
  const existing = await byClerkId()
  if (existing) return existing
  // A session can outlive the account by a minute; it must not bring it back (ADR 0069).
  const [deleted] = await db
    .select({ clerkId: accountDeletions.clerkId })
    .from(accountDeletions)
    .where(eq(accountDeletions.clerkId, identity.clerkId))
  if (deleted) throw new AccountDeletedError()
  try {
    const [row] = await db
      .insert(users)
      .values({ clerkId: identity.clerkId, email, name: identity.name })
      .onConflictDoUpdate({
        target: users.email,
        set: { clerkId: identity.clerkId },
        setWhere: sql`${users.clerkId} is null or ${users.clerkId} = excluded.clerk_id`,
      })
      .returning({ id: users.id })
    if (row) return row
  } catch (e) {
    if (!isUniqueViolation(e)) throw e
    const raced = await byClerkId()
    if (raced) return raced
    throw e
  }
  // Email already linked to a different Clerk account: refuse rather than merge.
  throw new IdentityConflictError()
}

export async function getUserIdByClerkId(db: Database, clerkId: string): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.clerkId, clerkId))
  return row?.id ?? null
}

export async function getOwnProfile(db: Database, ctx: UserContext): Promise<OwnProfile> {
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx.select(ownColumns).from(users).where(eq(users.id, ctx.userId))
    if (!row) throw notFound('User')
    return row
  })
}

export async function updateOwnProfile(
  db: Database,
  ctx: UserContext,
  patch: {
    name?: string
    position?: string | null
    phoneNumber?: string | null
    dateOfBirth?: string | null
    photoKey?: string | null
  },
): Promise<OwnProfile> {
  // VN mobiles are stored in E.164, so the verified number is recognised in any spelling
  // (changing the number clears its verification: a trigger, ADR 0041).
  const phone = patch.phoneNumber?.trim()
  const normalized =
    phone === undefined ? {} : { phoneNumber: phone ? (vnMobileOrNull(phone) ?? phone) : null }
  const set = { ...patch, ...normalized }
  // An update without values is an error in drizzle; here it means nothing changed.
  if (Object.values(set).every((v) => v === undefined)) return getOwnProfile(db, ctx)
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx
      .update(users)
      .set(set)
      .where(eq(users.id, ctx.userId))
      .returning(ownColumns)
    if (!row) throw notFound('User')
    return row
  })
}
